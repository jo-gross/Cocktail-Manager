/**
 * Zod schemas + ResourceApiDocs for the operator profiles of bar devices (v1, docs/DEVICES.md "Operators"). Pure
 * module (zod + type-only enums) so scripts/generate-openapi.ts can import it without pulling the Prisma runtime.
 *
 * A profile is a person who signs in on the bar's devices with a PIN: staff without an account (created by managers,
 * bar rights only, never a member or a seat) or the profile of a member (created by the member under "Mein
 * Bar-Profil", acting with the member's live role, capped by the device). PINs are write-only: no answer contains one,
 * and managers never see them.
 */
import { z } from '@lib/openapi/zod';
import { ApiTags } from '@lib/openapi/tags';
import { DateTimeString, WorkspaceIdParam } from '@lib/schemas/common';
import { STATION_COLOR_VALUES } from '@lib/stations/palette';
import { MAX_STATIONS } from '@lib/stations/stationRules';
import { MAX_PROFILE_NAME_LENGTH, MAX_PROFILES } from '@lib/profiles/config';
import { MANAGER_MIN_PIN_LENGTH, PIN_MAX_LENGTH, PIN_MIN_LENGTH, PIN_PATTERN } from '@lib/profiles/pin';
import { PROFILE_HARD_LOCK_FAILURES } from '@lib/profiles/lockout';
import type { ResourceApiDoc } from '@lib/openapi/types';

export { MAX_PROFILE_NAME_LENGTH, MAX_PROFILES };

export const PROFILE_KINDS = ['staff', 'member'] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];

const ProfileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_PROFILE_NAME_LENGTH)
  .openapi({ description: `Name in the profile picker of the devices (1–${MAX_PROFILE_NAME_LENGTH} characters).`, example: 'Anna' });

const ProfileColorSchema = z.enum(STATION_COLOR_VALUES).openapi({
  description: 'Colour from the station palette (#rrggbb), shown in the picker and as the origin of queue entries.',
  example: STATION_COLOR_VALUES[0],
});

export const PinSchema = z
  .string()
  .regex(PIN_PATTERN, `The PIN has ${PIN_MIN_LENGTH} to ${PIN_MAX_LENGTH} digits`)
  .openapi({
    description: `${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} digits; the bar's \`minPinLength\` applies, for the own profile of a member with MANAGER or above at least ${MANAGER_MIN_PIN_LENGTH} (400 \`PIN_TOO_SHORT\`). Stored as a bcrypt hash, never returned.`,
    example: '4711',
  });

const StationIdsSchema = z
  .array(z.string().min(1).max(100))
  .max(MAX_STATIONS)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'Station ids must be unique' })
  .openapi({ description: 'Stations of this workspace; devices with stations show the profile only when they share one. Empty: every device.' });

const MemberRefSchema = z
  .object({ id: z.string(), name: z.string().nullable() })
  .openapi('ProfileMember', { description: 'A member (id and name, never the email).' });

export const ProfileDtoSchema = z
  .object({
    id: z.string(),
    displayName: z.string(),
    color: z.string(),
    kind: z
      .enum(PROFILE_KINDS)
      .openapi({ description: '`staff`: without an account (bar rights only); `member`: the profile of a member, managed by the member.' }),
    member: z.union([MemberRefSchema, z.null()]).openapi({ description: 'The member of a member profile; null for staff and when the member was deleted.' }),
    stationIds: z.array(z.string()),
    archivedAt: DateTimeString.nullable().openapi({ description: 'Archived profiles cannot sign in and are not offered on devices.' }),
    lockedUntil: DateTimeString.nullable().openapi({
      description: 'End of the PIN lock after too many wrong PINs; null while the profile is not locked for a while (see `hardLocked`).',
    }),
    hardLocked: z.boolean().openapi({
      description: `Locked after ${PROFILE_HARD_LOCK_FAILURES} wrong PINs until a manager unlocks it (\`POST …/unlock\`) or the PIN changes; time does not lift it.`,
    }),
    lastUsedAt: DateTimeString.nullable().openapi({
      description: 'Last successful sign-in on a device; kept only while the bar attributes profiles (`attributeProfiles`), else null.',
    }),
    createdAt: DateTimeString,
  })
  .openapi('Profile');

export type ProfileDto = z.infer<typeof ProfileDtoSchema>;

export const ProfileListQuerySchema = z.object({
  status: z
    .enum(['active', 'all'])
    .default('all')
    .openapi({ description: '`active`: profiles that are not archived; `all` (default) also the archived ones.' }),
});

export const ProfileCreateSchema = z
  .object({
    displayName: ProfileNameSchema,
    color: ProfileColorSchema.optional().openapi({ description: 'Omitted: a random palette colour no active profile of the bar uses yet.' }),
    pin: PinSchema,
    stationIds: StationIdsSchema.optional(),
  })
  .openapi('ProfileCreateInput');

export type ProfileCreateInput = z.infer<typeof ProfileCreateSchema>;

export const ProfileUpdateSchema = z
  .object({
    displayName: ProfileNameSchema.optional(),
    color: ProfileColorSchema.optional(),
    stationIds: StationIdsSchema.optional(),
    archived: z.boolean().optional().openapi({ description: '`true` archives the profile (its sessions end), `false` restores it.' }),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), { message: 'Nothing to change' })
  .openapi('ProfileUpdateInput');

export type ProfileUpdateInput = z.infer<typeof ProfileUpdateSchema>;

export const ProfileResetPinSchema = z.object({ pin: PinSchema }).openapi('ProfileResetPinInput');

export type ProfileResetPinInput = z.infer<typeof ProfileResetPinSchema>;

/** "Mein Bar-Profil": the caller's own profile in this bar. */
export const OwnProfileDtoSchema = z
  .object({
    profile: z
      .union([
        z.object({
          id: z.string(),
          displayName: z.string(),
          color: z.string(),
          archived: z.boolean().openapi({ description: 'Archived (e.g. removed by the member); setting a PIN restores it.' }),
          lockedUntil: DateTimeString.nullable(),
          hardLocked: z.boolean().openapi({ description: 'Locked until a manager unlocks it; a new PIN lifts it as well.' }),
          pinUpdateRequired: z.boolean().openapi({
            description: `The member is MANAGER or above and the PIN has fewer than ${MANAGER_MIN_PIN_LENGTH} digits (or was set before its length was noted): devices refuse it until a new PIN is set.`,
          }),
        }),
        z.null(),
      ])
      .openapi({ description: 'The own profile, or null while the member has none.' }),
    minPinLength: z
      .number()
      .int()
      .openapi({
        description: `The shortest PIN of this member's profile: the bar's \`minPinLength\`, for MANAGER and above at least ${MANAGER_MIN_PIN_LENGTH}.`,
      }),
  })
  .openapi('OwnProfile');

export type OwnProfileDto = z.infer<typeof OwnProfileDtoSchema>;

export const OwnProfileUpdateSchema = z
  .object({
    displayName: ProfileNameSchema,
    color: ProfileColorSchema.optional().openapi({
      description: 'Omitted: kept for an existing profile; a new one gets a random palette colour no active profile uses yet.',
    }),
    pin: PinSchema.optional().openapi({ description: 'Needed to create (or restore) the profile; a new PIN ends its sessions on every device.' }),
  })
  .openapi('OwnProfileUpdateInput');

export type OwnProfileUpdateInput = z.infer<typeof OwnProfileUpdateSchema>;

export const ProfileItemParams = WorkspaceIdParam.extend({ profileId: z.string() });

/** Result of archiving: how many profiles were archived now (0 when it was archived already). */
export const ProfileArchiveResultSchema = z
  .object({ count: z.number().int().openapi({ description: 'Number of profiles archived by this call.' }) })
  .openapi('ProfileArchiveResult');

export const profilesCollectionApiDoc = {
  basePath: '/workspaces/{workspaceId}/profiles',
  operations: {
    GET: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesProfiles],
      permission: 'PROFILES_READ',
      summary: 'List profiles',
      description: 'Profiles of the workspace (staff and member profiles), active ones first, then by name. PINs are never part of an answer.',
      params: WorkspaceIdParam,
      query: ProfileListQuerySchema,
      response: z.array(ProfileDtoSchema),
    },
    POST: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesProfiles],
      permission: 'PROFILES_UPDATE',
      summary: 'Create profile',
      description: `Creates a profile without an account (bar rights only; it is no member and counts as no seat). At most ${MAX_PROFILES} profiles per workspace are not archived.`,
      params: WorkspaceIdParam,
      body: ProfileCreateSchema,
      response: ProfileDtoSchema,
      errorResponses: {
        400: "The PIN is shorter than the bar's `minPinLength` (`PIN_TOO_SHORT`), or a station does not belong to this workspace (`INVALID_REFERENCE`).",
        409: `The workspace already has ${MAX_PROFILES} profiles (\`PROFILE_LIMIT_REACHED\`).`,
      },
    },
  },
} satisfies ResourceApiDoc;

export const profilesItemApiDoc = {
  basePath: '/workspaces/{workspaceId}/profiles/{profileId}',
  operations: {
    PATCH: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesProfiles],
      permission: 'PROFILES_UPDATE',
      summary: 'Edit profile',
      description: 'Renames, recolours, assigns stations, archives or restores a profile without an account; omitted fields keep their value.',
      params: ProfileItemParams,
      body: ProfileUpdateSchema,
      response: ProfileDtoSchema,
      errorResponses: {
        400: 'A station does not belong to this workspace (`INVALID_REFERENCE`).',
        404: 'Profile not found.',
        409: `Member profiles are managed by their member (\`PROFILE_MANAGED_BY_MEMBER\`); the profile is archived (\`PROFILE_ARCHIVED\`); restoring would exceed ${MAX_PROFILES} profiles (\`PROFILE_LIMIT_REACHED\`).`,
      },
    },
    DELETE: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesProfiles],
      permission: 'PROFILES_UPDATE',
      summary: 'Archive profile',
      description:
        'Archives a profile without an account: its operator sessions end at once and devices stop offering it. Queue entries, bookings and audit entries keep it. `count` is 0 when it was archived already.',
      params: ProfileItemParams,
      response: ProfileArchiveResultSchema,
      errorResponses: { 404: 'Profile not found.', 409: 'Member profiles are managed by their member (`PROFILE_MANAGED_BY_MEMBER`).' },
    },
  },
} satisfies ResourceApiDoc;

export const profileResetPinApiDoc = {
  basePath: '/workspaces/{workspaceId}/profiles/{profileId}/reset-pin',
  operations: {
    POST: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesProfiles],
      permission: 'PROFILES_UPDATE',
      summary: 'Reset PIN',
      description:
        'Sets a new PIN for a profile without an account (the old one is never shown). Every operator session of the profile ends, and a PIN lock is lifted.',
      params: ProfileItemParams,
      body: ProfileResetPinSchema,
      response: ProfileDtoSchema,
      errorResponses: {
        400: "The PIN is shorter than the bar's `minPinLength` (`PIN_TOO_SHORT`).",
        404: 'Profile not found.',
        409: 'Member profiles are managed by their member (`PROFILE_MANAGED_BY_MEMBER`); the profile is archived (`PROFILE_ARCHIVED`).',
      },
    },
  },
} satisfies ResourceApiDoc;

export const profileUnlockApiDoc = {
  basePath: '/workspaces/{workspaceId}/profiles/{profileId}/unlock',
  operations: {
    POST: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesProfiles],
      permission: 'PROFILES_UPDATE',
      summary: 'Unlock profile',
      description:
        'Lifts the PIN lock of a profile (also of a member profile), the lock for a while as well as the one until a manager unlocks it, and resets its count of wrong PINs. The escalation stays: the next locks of the profile keep growing until a correct PIN.',
      params: ProfileItemParams,
      response: ProfileDtoSchema,
      errorResponses: { 404: 'Profile not found.' },
    },
  },
} satisfies ResourceApiDoc;

export const ownProfileApiDoc = {
  basePath: '/workspaces/{workspaceId}/profiles/me',
  operations: {
    GET: {
      roles: ['USER'],
      tags: [ApiTags.devicesProfiles],
      permission: null,
      // The caller's own profile: a personal session only, never an API key.
      sessionOnly: true,
      summary: 'Get own profile',
      description: 'The profile of the signed-in member in this workspace ("Mein Bar-Profil"), or null, with the PIN rules of the bar.',
      params: WorkspaceIdParam,
      response: OwnProfileDtoSchema,
    },
    PUT: {
      roles: ['USER'],
      tags: [ApiTags.devicesProfiles],
      permission: null,
      sessionOnly: true,
      summary: 'Set own profile',
      description:
        "Creates, changes or restores the member's own profile. On a device it acts with the member's live role, capped by the device. A new PIN ends its sessions on every device.",
      params: WorkspaceIdParam,
      body: OwnProfileUpdateSchema,
      response: OwnProfileDtoSchema,
      errorResponses: {
        400: `The PIN is missing for a new or archived profile (\`PIN_REQUIRED\`) or shorter than \`minPinLength\` of \`GET\` (\`PIN_TOO_SHORT\`; the bar's, for MANAGER and above at least ${MANAGER_MIN_PIN_LENGTH}).`,
        409: `The workspace already has ${MAX_PROFILES} profiles (\`PROFILE_LIMIT_REACHED\`).`,
      },
    },
    DELETE: {
      roles: ['USER'],
      tags: [ApiTags.devicesProfiles],
      permission: null,
      sessionOnly: true,
      summary: 'Remove own profile',
      description: "Archives the member's own profile: its operator sessions end at once. `count` is 0 without an active profile.",
      params: WorkspaceIdParam,
      response: ProfileArchiveResultSchema,
    },
  },
} satisfies ResourceApiDoc;
