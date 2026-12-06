/**
 * Version-agnostic business logic for the operator profiles of bar devices (v1, docs/DEVICES.md "Operators").
 *
 * - Managers keep the profiles without an account (staff): create, edit, archive, reset the PIN, unlock. Member
 *   profiles are listed read-only with their member; managers may only unlock them.
 * - Members keep their own profile ("Mein Bar-Profil", one per member and bar).
 *
 * PINs are hashed with bcrypt before the transaction and never returned (only their length is kept, for the 6-digit
 * rule of MANAGER members); every change of a PIN raises `pinVersion`, lifts the profile's PIN locks and ends its
 * operator sessions. Every change is audited (never with a PIN or its hash) and notifies the
 * `operator` topic, so devices reload their pickers and operators.
 */
import prisma from '../../../prisma/prisma';
import type { Prisma, User, Workspace } from '@generated/prisma/client';
import { createLog } from '@lib/auditLog';
import { assertIdsInWorkspace } from '@lib/api/scope';
import { lockWorkspaceScope, runTx, type Db, type Tx } from '@lib/db/tx';
import { ApiError } from '@lib/http/ApiError';
import { actorUserId, type Actor } from '@lib/http/requestAuth';
import { notifyOperatorEvent } from '@lib/events/notify';
import { PROFILE_LOCK_RESET, PROFILE_LOCK_UNLOCKED, profileLock } from '@lib/profiles/lockout';
import { archiveProfile, endProfileSessions, PROFILE_ENTITY } from '@lib/profiles/lifecycle';
import { loadDeviceDefaults } from '@lib/profiles/defaults.server';
import { hashPin } from '@lib/profiles/secrets';
import { isValidPin, pinUpdateRequired, requiredPinLength } from '@lib/profiles/pin';
import { pickProfileColor } from '@lib/profiles/color';
import {
  MAX_PROFILES,
  type OwnProfileDto,
  type OwnProfileUpdateInput,
  type ProfileCreateInput,
  type ProfileDto,
  type ProfileUpdateInput,
} from '@lib/schemas/profiles';

const PROFILES_LOCK = 'profiles';

/** The chosen colour, else a random one no active profile of the bar uses yet (call under `PROFILES_LOCK`). */
async function profileColorFor(tx: Tx, workspaceId: string, chosen: string | undefined): Promise<string> {
  if (chosen) return chosen;
  const used = await tx.workspaceProfile.findMany({ where: { workspaceId, archivedAt: null }, select: { color: true } });
  return pickProfileColor(used.map((profile) => profile.color));
}

const profileInclude = {
  stations: { select: { stationId: true, station: { select: { name: true } } }, orderBy: { stationId: 'asc' } },
  linkedUser: { select: { id: true, name: true } },
} satisfies Prisma.WorkspaceProfileInclude;

type ProfileRow = Prisma.WorkspaceProfileGetPayload<{ include: typeof profileInclude }>;

const iso = (date: Date | null) => (date ? date.toISOString() : null);

/** The timed PIN lock (null while there is none, or the profile is locked until a manager unlocks it) and the hard lock. */
function lockFields(profile: Pick<ProfileRow, 'lockedUntil' | 'pinHardLockedAt'>, now: Date): { lockedUntil: string | null; hardLocked: boolean } {
  const lock = profileLock(profile, now);
  return { lockedUntil: lock?.kind === 'timed' ? lock.until.toISOString() : null, hardLocked: lock?.kind === 'hard' };
}

/** A new PIN: its length is noted, and the count, escalation and locks of the old one end with it. */
function newPinData(pinHash: string, pin: string) {
  return { pinHash, pinLength: pin.length, pinVersion: { increment: 1 }, ...PROFILE_LOCK_RESET };
}

function toProfileDto(profile: ProfileRow, now = new Date()): ProfileDto {
  return {
    id: profile.id,
    displayName: profile.displayName,
    color: profile.color,
    kind: profile.isMemberProfile ? 'member' : 'staff',
    member: profile.linkedUser ? { id: profile.linkedUser.id, name: profile.linkedUser.name } : null,
    stationIds: profile.stations.map((entry) => entry.stationId),
    archivedAt: iso(profile.archivedAt),
    ...lockFields(profile, now),
    lastUsedAt: iso(profile.lastUsedAt),
    createdAt: profile.createdAt.toISOString(),
  };
}

/** Audit snapshot: name, colour, kind, stations (names) and archive state; never the PIN or its hash. */
function auditSnapshot(profile: ProfileRow, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    displayName: profile.displayName,
    color: profile.color,
    kind: profile.isMemberProfile ? 'member' : 'staff',
    stations: profile.stations.map((entry) => entry.station.name),
    archivedAt: iso(profile.archivedAt),
    ...extra,
  };
}

function personActor(user: User): Actor {
  return { userId: actorUserId(user.id), deviceId: null };
}

async function findProfile(tx: Tx, workspaceId: string, profileId: string): Promise<ProfileRow | null> {
  return tx.workspaceProfile.findFirst({ where: { id: profileId, workspaceId }, include: profileInclude });
}

async function requireProfile(tx: Tx, workspaceId: string, profileId: string): Promise<ProfileRow> {
  const profile = await findProfile(tx, workspaceId, profileId);
  if (!profile) throw new ApiError(404, 'NOT_FOUND', 'Profile not found');
  return profile;
}

function assertStaffProfile(profile: ProfileRow): void {
  if (profile.isMemberProfile) throw new ApiError(409, 'PROFILE_MANAGED_BY_MEMBER', 'Member profiles are managed by their member');
}

/** The PIN is at least as long as the bar wants (the schema already allows 4–8 digits only). */
async function assertPinLength(workspaceId: string, pin: string): Promise<void> {
  const { minPinLength } = await loadDeviceDefaults(workspaceId);
  if (!isValidPin(pin, minPinLength)) throw new ApiError(400, 'PIN_TOO_SHORT', `The PIN needs at least ${minPinLength} digits`);
}

/** Room for one more profile that is not archived (under the `profiles` workspace lock). */
async function assertProfileRoom(tx: Tx, workspaceId: string): Promise<void> {
  const active = await tx.workspaceProfile.count({ where: { workspaceId, archivedAt: null } });
  if (active >= MAX_PROFILES) throw new ApiError(409, 'PROFILE_LIMIT_REACHED', `A workspace has at most ${MAX_PROFILES} profiles`);
}

async function replaceStations(tx: Tx, profileId: string, stationIds: string[]): Promise<void> {
  await tx.workspaceProfileStation.deleteMany({ where: { profileId } });
  if (stationIds.length > 0) await tx.workspaceProfileStation.createMany({ data: stationIds.map((stationId) => ({ profileId, stationId })) });
}

// ---------------------------------------------------------------------------
// Management (managers)
// ---------------------------------------------------------------------------

export async function listProfiles(workspace: Workspace, query: { status: 'active' | 'all' }): Promise<ProfileDto[]> {
  const profiles = await prisma.workspaceProfile.findMany({
    where: { workspaceId: workspace.id, ...(query.status === 'active' ? { archivedAt: null } : {}) },
    include: profileInclude,
  });
  const now = new Date();
  return profiles
    .sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null) || a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id))
    .map((profile) => toProfileDto(profile, now));
}

export async function createProfile(workspace: Workspace, user: User, input: ProfileCreateInput): Promise<ProfileDto> {
  await assertPinLength(workspace.id, input.pin);
  const pinHash = await hashPin(input.pin);
  const created = await runTx(async (tx) => {
    await lockWorkspaceScope(tx, workspace.id, PROFILES_LOCK);
    await assertProfileRoom(tx, workspace.id);
    const stationIds = input.stationIds ?? [];
    await assertIdsInWorkspace(tx, workspace.id, { station: stationIds });
    const { id } = await tx.workspaceProfile.create({
      data: {
        workspaceId: workspace.id,
        displayName: input.displayName,
        color: await profileColorFor(tx, workspace.id, input.color),
        pinHash,
        pinLength: input.pin.length,
        stations: { create: stationIds.map((stationId) => ({ stationId })) },
      },
      select: { id: true },
    });
    const profile = (await findProfile(tx, workspace.id, id))!;
    await createLog(tx, workspace.id, personActor(user), PROFILE_ENTITY, id, 'CREATE', null, auditSnapshot(profile));
    await notifyOperatorEvent(tx, workspace.id, null);
    return profile;
  });
  return toProfileDto(created);
}

export async function updateProfile(workspace: Workspace, user: User, profileId: string, input: ProfileUpdateInput): Promise<ProfileDto> {
  const updated = await runTx(async (tx) => {
    await lockWorkspaceScope(tx, workspace.id, PROFILES_LOCK);
    const before = await requireProfile(tx, workspace.id, profileId);
    assertStaffProfile(before);
    const restoring = input.archived === false && before.archivedAt !== null;
    if (before.archivedAt && !restoring) throw new ApiError(409, 'PROFILE_ARCHIVED', 'The profile is archived');
    if (restoring) await assertProfileRoom(tx, workspace.id);
    if (input.stationIds) await assertIdsInWorkspace(tx, workspace.id, { station: input.stationIds });

    const now = new Date();
    const { stationIds, archived, ...fields } = input;
    await tx.workspaceProfile.update({ where: { id: profileId }, data: { ...fields, ...(restoring ? { archivedAt: null } : {}) } });
    if (stationIds) await replaceStations(tx, profileId, stationIds);
    const after = (await findProfile(tx, workspace.id, profileId))!;
    await createLog(tx, workspace.id, personActor(user), PROFILE_ENTITY, profileId, 'UPDATE', auditSnapshot(before), auditSnapshot(after));
    if (archived === true) await archiveProfile(tx, after, personActor(user), 'archived', now);
    else await notifyOperatorEvent(tx, workspace.id, null);
    return (await findProfile(tx, workspace.id, profileId))!;
  });
  return toProfileDto(updated);
}

export async function archiveProfileById(workspace: Workspace, user: User, profileId: string): Promise<{ count: number }> {
  return runTx(async (tx) => {
    const profile = await requireProfile(tx, workspace.id, profileId);
    assertStaffProfile(profile);
    return { count: (await archiveProfile(tx, profile, personActor(user), 'archived', new Date())) ? 1 : 0 };
  });
}

export async function resetProfilePin(workspace: Workspace, user: User, profileId: string, pin: string): Promise<ProfileDto> {
  await assertPinLength(workspace.id, pin);
  const pinHash = await hashPin(pin);
  const updated = await runTx(async (tx) => {
    const profile = await requireProfile(tx, workspace.id, profileId);
    assertStaffProfile(profile);
    if (profile.archivedAt) throw new ApiError(409, 'PROFILE_ARCHIVED', 'The profile is archived');
    const now = new Date();
    const { pinVersion } = await tx.workspaceProfile.update({
      where: { id: profileId },
      data: newPinData(pinHash, pin),
      select: { pinVersion: true },
    });
    await endProfileSessions(tx, workspace.id, profileId, 'PIN_CHANGED', now);
    await createLog(tx, workspace.id, personActor(user), PROFILE_ENTITY, profileId, 'UPDATE', auditSnapshot(profile, { pinVersion: profile.pinVersion }), {
      ...auditSnapshot(profile, { pinVersion }),
      reason: 'pin reset',
    });
    return (await findProfile(tx, workspace.id, profileId))!;
  });
  return toProfileDto(updated);
}

export async function unlockProfile(workspace: Workspace, user: User, profileId: string): Promise<ProfileDto> {
  const updated = await runTx(async (tx) => {
    const profile = await requireProfile(tx, workspace.id, profileId);
    const now = new Date();
    await tx.workspaceProfile.update({ where: { id: profileId }, data: PROFILE_LOCK_UNLOCKED });
    const lock = profileLock(profile, now);
    if (lock) {
      await createLog(
        tx,
        workspace.id,
        personActor(user),
        PROFILE_ENTITY,
        profileId,
        'UPDATE',
        { displayName: profile.displayName, ...lockFields(profile, now) },
        {
          displayName: profile.displayName,
          lockedUntil: null,
          hardLocked: false,
          reason: 'unlocked',
        },
      );
      await notifyOperatorEvent(tx, workspace.id, null);
    }
    return (await findProfile(tx, workspace.id, profileId))!;
  });
  return toProfileDto(updated);
}

// ---------------------------------------------------------------------------
// Own profile (members)
// ---------------------------------------------------------------------------

/** `minPinLength` is the member's: the bar's, for MANAGER and above at least 6. */
function toOwnProfileDto(profile: ProfileRow | null, minPinLength: number, memberRole: string | null, now = new Date()): OwnProfileDto {
  return {
    profile: profile
      ? {
          id: profile.id,
          displayName: profile.displayName,
          color: profile.color,
          archived: profile.archivedAt !== null,
          ...lockFields(profile, now),
          pinUpdateRequired: pinUpdateRequired(profile, memberRole),
        }
      : null,
    minPinLength,
  };
}

function findOwnProfile(db: Db, workspaceId: string, userId: string): Promise<ProfileRow | null> {
  return db.workspaceProfile.findUnique({ where: { workspaceId_linkedUserId: { workspaceId, linkedUserId: userId } }, include: profileInclude });
}

/** The caller's role in the bar and the shortest PIN of their profile. */
async function ownPinRule(workspaceId: string, userId: string): Promise<{ memberRole: string | null; minPinLength: number }> {
  const [membership, defaults] = await Promise.all([
    prisma.workspaceUser.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { role: true } }),
    loadDeviceDefaults(workspaceId),
  ]);
  const memberRole = membership?.role ?? null;
  return { memberRole, minPinLength: requiredPinLength(defaults.minPinLength, memberRole) };
}

export async function getOwnProfile(workspace: Workspace, user: User): Promise<OwnProfileDto> {
  const [profile, rule] = await Promise.all([findOwnProfile(prisma, workspace.id, user.id), ownPinRule(workspace.id, user.id)]);
  return toOwnProfileDto(profile, rule.minPinLength, rule.memberRole);
}

export async function setOwnProfile(workspace: Workspace, user: User, input: OwnProfileUpdateInput): Promise<OwnProfileDto> {
  const rule = await ownPinRule(workspace.id, user.id);
  if (input.pin !== undefined && !isValidPin(input.pin, rule.minPinLength)) {
    throw new ApiError(400, 'PIN_TOO_SHORT', `The PIN needs at least ${rule.minPinLength} digits`);
  }
  const pinHash = input.pin !== undefined ? await hashPin(input.pin) : null;
  const saved = await runTx(async (tx) => {
    await lockWorkspaceScope(tx, workspace.id, PROFILES_LOCK);
    const before = await findOwnProfile(tx, workspace.id, user.id);
    const now = new Date();
    const actor = personActor(user);
    if (!before || before.archivedAt) {
      if (!pinHash) throw new ApiError(400, 'PIN_REQUIRED', 'A new profile needs a PIN');
      await assertProfileRoom(tx, workspace.id);
    }

    if (!before) {
      const { id } = await tx.workspaceProfile.create({
        data: {
          workspaceId: workspace.id,
          displayName: input.displayName,
          color: await profileColorFor(tx, workspace.id, input.color),
          pinHash: pinHash!,
          pinLength: input.pin!.length,
          isMemberProfile: true,
          linkedUserId: user.id,
        },
        select: { id: true },
      });
      const created = (await findProfile(tx, workspace.id, id))!;
      await createLog(tx, workspace.id, actor, PROFILE_ENTITY, id, 'CREATE', null, auditSnapshot(created));
      await notifyOperatorEvent(tx, workspace.id, null);
      return created;
    }

    await tx.workspaceProfile.update({
      where: { id: before.id },
      data: {
        displayName: input.displayName,
        ...(input.color ? { color: input.color } : {}),
        ...(before.archivedAt ? { archivedAt: null } : {}),
        ...(pinHash ? newPinData(pinHash, input.pin!) : {}),
      },
    });
    if (pinHash) await endProfileSessions(tx, workspace.id, before.id, 'PIN_CHANGED', now);
    const after = (await findProfile(tx, workspace.id, before.id))!;
    await createLog(
      tx,
      workspace.id,
      actor,
      PROFILE_ENTITY,
      before.id,
      'UPDATE',
      auditSnapshot(before, { pinVersion: before.pinVersion }),
      auditSnapshot(after, { pinVersion: after.pinVersion }),
    );
    await notifyOperatorEvent(tx, workspace.id, null);
    return after;
  });
  return toOwnProfileDto(saved, rule.minPinLength, rule.memberRole);
}

export async function removeOwnProfile(workspace: Workspace, user: User): Promise<{ count: number }> {
  return runTx(async (tx) => {
    const profile = await findOwnProfile(tx, workspace.id, user.id);
    if (!profile || profile.archivedAt) return { count: 0 };
    return { count: (await archiveProfile(tx, profile, personActor(user), 'archived', new Date())) ? 1 : 0 };
  });
}
