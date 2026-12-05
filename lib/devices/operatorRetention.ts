/**
 * Retention of operator sessions (docs/DEVICES.md "Attribution and privacy"). Runs at most once a minute per process:
 * at app start, after an operator signs in and from the regular re-check of open event streams (so it also runs while
 * nobody signs in). An instance without operator sessions and last sign-ins costs one cheap query per run.
 * - A bar that attributes profiles keeps who was signed in on which device and when for 90 days.
 * - A bar that does not keeps only active sessions: they are deleted as soon as they end (lib/profiles/lifecycle.ts).
 *   The sweep removes what is left: sessions ended before the attribution was switched off, sessions that are over
 *   without a request that noticed it (12 hours after the PIN, or longer without activity than the lock time of their
 *   device: its own, else the bar's default), and last sign-ins of profiles (`lastUsedAt`) written by a sign-in that
 *   raced the switch.
 */
import prisma from '../../prisma/prisma';
import { MIN_AUTO_LOCK_SECONDS } from '@lib/devices/config';
import { OPERATOR_MAX_SESSION_MS, OPERATOR_SESSION_RETENTION_DAYS } from '@lib/profiles/config';
import { loadDeviceDefaults } from '@lib/profiles/defaults.server';
import { effectiveAutoLockSeconds } from './operatorRules';

export const OPERATOR_RETENTION_INTERVAL_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

let lastRunAt: number | null = null;

const withoutAttribution = { WorkspaceSetting: { none: { setting: 'attributeProfiles', value: 'true' } } } as const;

/** Whether anything could be due: any operator session, or a profile with a last sign-in. */
async function anythingToPrune(): Promise<boolean> {
  const [{ due }] = await prisma.$queryRaw<Array<{ due: boolean }>>`
    SELECT EXISTS (SELECT 1 FROM "DeviceOperatorSession") OR EXISTS (SELECT 1 FROM "WorkspaceProfile" WHERE "lastUsedAt" IS NOT NULL) AS due`;
  return due;
}

/** Open sessions of bars without attribution whose inactivity lock of their device has passed. */
async function timedOutSessionIds(now: Date): Promise<string[]> {
  const candidates = await prisma.deviceOperatorSession.findMany({
    where: { endedAt: null, lastActivityAt: { lte: new Date(now.getTime() - MIN_AUTO_LOCK_SECONDS * 1000) }, device: { workspace: withoutAttribution } },
    select: { id: true, lastActivityAt: true, device: { select: { workspaceId: true, autoLockSeconds: true } } },
  });
  if (candidates.length === 0) return [];
  const workspaceIds = [...new Set(candidates.map((session) => session.device.workspaceId))];
  const barDefaults = new Map(await Promise.all(workspaceIds.map(async (id) => [id, (await loadDeviceDefaults(id)).autoLockSeconds] as const)));
  return candidates
    .filter((session) => {
      const lockSeconds = effectiveAutoLockSeconds(session.device, barDefaults.get(session.device.workspaceId)!);
      return now.getTime() - session.lastActivityAt.getTime() >= lockSeconds * 1000;
    })
    .map((session) => session.id);
}

export async function pruneOperatorSessions(now: Date = new Date()): Promise<number> {
  if (!(await anythingToPrune())) return 0;
  const expired = await prisma.deviceOperatorSession.deleteMany({
    where: { startedAt: { lt: new Date(now.getTime() - OPERATOR_SESSION_RETENTION_DAYS * DAY_MS) } },
  });
  const unattributed = await prisma.deviceOperatorSession.deleteMany({
    where: {
      device: { workspace: withoutAttribution },
      OR: [{ endedAt: { not: null } }, { startedAt: { lt: new Date(now.getTime() - OPERATOR_MAX_SESSION_MS) } }],
    },
  });
  const timedOut = await timedOutSessionIds(now);
  // `endedAt: null` again: a session a request ended meanwhile is handled there.
  const unnoticed = timedOut.length > 0 ? await prisma.deviceOperatorSession.deleteMany({ where: { id: { in: timedOut }, endedAt: null } }) : { count: 0 };
  await prisma.workspaceProfile.updateMany({ where: { lastUsedAt: { not: null }, workspace: withoutAttribution }, data: { lastUsedAt: null } });
  return expired.count + unattributed.count + unnoticed.count;
}

/**
 * Prunes when the last run of this process is at least a minute ago. Never throws: retention must not fail a sign-in
 * or a stream.
 */
export async function pruneOperatorSessionsPeriodically(now: number = Date.now()): Promise<void> {
  if (lastRunAt !== null && now - lastRunAt < OPERATOR_RETENTION_INTERVAL_MS) return;
  lastRunAt = now;
  try {
    const deleted = await pruneOperatorSessions(new Date(now));
    if (deleted > 0) console.info(`[DeviceOperatorSession] Retention: ${deleted} sessions deleted.`);
  } catch (error) {
    console.error('[DeviceOperatorSession] Retention failed; the next run in a minute tries again.', error);
  }
}

/** Tests only: the next call of `pruneOperatorSessionsPeriodically` runs. */
export function resetOperatorRetentionForTests(): void {
  lastRunAt = null;
}
