/**
 * Zod schemas + ResourceApiDocs for bar devices (v1, docs/DEVICES.md). Pure module (zod + type-only enums) so
 * scripts/generate-openapi.ts can import it without pulling the Prisma runtime.
 *
 * A device is a browser paired with one bar. Managers create pairing codes (each use creates a device from the code's
 * template), configure devices and revoke them. Devices themselves never reach these operations: they pair, read
 * their own configuration and unpair through the hand-wired `/api/device/*` routes.
 */
import { z } from '@lib/openapi/zod';
import { ApiTags } from '@lib/openapi/tags';
import { DateTimeString, WorkspaceIdParam } from '@lib/schemas/common';
import { DEVICE_ACCESS_LEVELS, DEVICE_BASE_ACCESS, OPERATOR_ROLES } from '@lib/devices/access';
import { STATION_GROUP_MODES } from '@lib/stations/groupDisplay';
import { MAX_STATIONS } from '@lib/stations/stationRules';
import { QUEUE_FILTERS } from '@lib/queue/view';
import { SUPPORTED_LOCALES } from '@lib/i18n/locales';
import {
  DEFAULT_DEVICE_CONFIG,
  DEVICE_MAX_ROLES,
  DEVICE_STATUSES,
  DEVICE_THEMES,
  MAX_AUTO_LOCK_SECONDS,
  MAX_DEVICE_NAME_LENGTH,
  MAX_OPEN_PAIRING_CODES,
  MIN_AUTO_LOCK_SECONDS,
  SINGLE_USE_CODE_MINUTES,
  type DeviceStatus,
} from '@lib/devices/config';
import type { ResourceApiDoc } from '@lib/openapi/types';

export {
  DEFAULT_DEVICE_CONFIG,
  DEVICE_MAX_ROLES,
  DEVICE_STATUSES,
  DEVICE_THEMES,
  MAX_AUTO_LOCK_SECONDS,
  MAX_DEVICE_NAME_LENGTH,
  MAX_OPEN_PAIRING_CODES,
  MIN_AUTO_LOCK_SECONDS,
  SINGLE_USE_CODE_MINUTES,
  type DeviceStatus,
};

const DeviceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_DEVICE_NAME_LENGTH)
  .openapi({
    description: `Display name (1–${MAX_DEVICE_NAME_LENGTH} characters), shown as the origin of the device's queue entries.`,
    example: 'Tresen links',
  });

const StationIdsSchema = z
  .array(z.string().min(1).max(100))
  .max(MAX_STATIONS)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'Station ids must be unique' })
  .openapi({ description: 'Stations of the device in their order (stations of this workspace); the first one is recorded on its queue entries.' });

/** Configurable fields of a device; every one optional (PATCH keeps omitted fields, templates take the defaults). */
const DeviceConfigFields = {
  stationIds: StationIdsSchema.optional(),
  baseAccess: z.enum(DEVICE_BASE_ACCESS).optional().openapi({
    description:
      'Without an operator: `LOCKED` requires PIN sign-in before accessing the bar, `VIEW` reads, `ORDER` also queues, and `BAR` also works the queue and books (default).',
  }),
  requireOperator: z.boolean().optional().openapi({ description: 'Without an operator the device only reads, unless base access is `LOCKED`.' }),
  maxRole: z
    .enum(DEVICE_MAX_ROLES)
    .optional()
    .openapi({ description: 'Highest role an operator of a member profile reaches on this device (default MANAGER; ADMIN and OWNER never apply).' }),
  groupMode: z.enum(STATION_GROUP_MODES).optional().openapi({ description: 'Group display of the bar view: `ALL`, `HIGHLIGHT` or `ONLY` (the stations).' }),
  allowShowAll: z.boolean().optional().openapi({ description: 'Whether `ONLY` offers "show all".' }),
  queueFilter: z.enum(QUEUE_FILTERS).optional().openapi({ description: 'Default queue filter: `ALL`, `MINE_FIRST`, `MINE_ONLY` or `STATION`.' }),
  autoLockSeconds: z
    .number()
    .int()
    .min(MIN_AUTO_LOCK_SECONDS)
    .max(MAX_AUTO_LOCK_SECONDS)
    .nullable()
    .optional()
    .openapi({ description: 'Inactivity lock of operators in seconds; null = the default of the bar.' }),
  language: z.enum(SUPPORTED_LOCALES).nullable().optional().openapi({ description: 'UI language of the device; null = the browser language.' }),
  theme: z.enum(DEVICE_THEMES).nullable().optional().openapi({ description: 'Theme of the device; null = the browser setting.' }),
  keepAwake: z.boolean().optional().openapi({ description: 'Keep the screen on while the bar view is open (default true).' }),
};

/** A complete device template as stored in a pairing code (defaults applied). */
export const DeviceTemplateSchema = z
  .object({
    name: DeviceNameSchema,
    stationIds: StationIdsSchema,
    baseAccess: z.enum(DEVICE_BASE_ACCESS),
    requireOperator: z.boolean(),
    maxRole: z.enum(DEVICE_MAX_ROLES),
    groupMode: z.enum(STATION_GROUP_MODES),
    allowShowAll: z.boolean(),
    queueFilter: z.enum(QUEUE_FILTERS),
    autoLockSeconds: z.number().int().min(MIN_AUTO_LOCK_SECONDS).max(MAX_AUTO_LOCK_SECONDS).nullable(),
    language: z.enum(SUPPORTED_LOCALES).nullable(),
    theme: z.enum(DEVICE_THEMES).nullable(),
    keepAwake: z.boolean(),
  })
  .openapi('DeviceTemplate');

export type DeviceTemplate = z.infer<typeof DeviceTemplateSchema>;

/** Name and configuration of new devices (pairing codes, "pair this browser"). */
export const DeviceTemplateInputSchema = z.object({ name: DeviceNameSchema, ...DeviceConfigFields }).openapi('DeviceTemplateInput');

export type DeviceTemplateInput = z.infer<typeof DeviceTemplateInputSchema>;

export function resolveDeviceTemplate(input: DeviceTemplateInput): DeviceTemplate {
  const config = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
  return { ...DEFAULT_DEVICE_CONFIG, ...config, name: input.name } as DeviceTemplate;
}

export const DeviceUpdateSchema = z
  .object({ name: DeviceNameSchema.optional(), ...DeviceConfigFields })
  .refine((input) => Object.values(input).some((value) => value !== undefined), { message: 'Nothing to change' })
  .openapi('DeviceUpdateInput');

export type DeviceUpdateInput = z.infer<typeof DeviceUpdateSchema>;

const PersonRefSchema = z
  .object({ id: z.string(), name: z.string().nullable() })
  .openapi('DevicePersonRef', { description: 'A member (id and name, never the email).' });

export const DeviceDtoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    status: z.enum(DEVICE_STATUSES).openapi({ description: '`active`, `revoked` or `expired` (unused for 90 days or older than 365 days).' }),
    access: z
      .enum(DEVICE_ACCESS_LEVELS)
      .openapi({ description: 'Effective access without an operator. `locked` has no workspace access; operators reach `bar` or `manage`.' }),
    stationIds: z.array(z.string()),
    baseAccess: z.enum(DEVICE_BASE_ACCESS),
    requireOperator: z.boolean(),
    maxRole: z.enum(DEVICE_MAX_ROLES),
    groupMode: z.enum(STATION_GROUP_MODES),
    allowShowAll: z.boolean(),
    queueFilter: z.enum(QUEUE_FILTERS),
    autoLockSeconds: z.number().int().nullable(),
    language: z.enum(SUPPORTED_LOCALES).nullable(),
    theme: z.enum(DEVICE_THEMES).nullable(),
    keepAwake: z.boolean(),
    pairedAt: DateTimeString,
    pairedBy: z.union([PersonRefSchema, z.null()]).openapi({ description: 'Who created the pairing code (or paired the browser); null when removed.' }),
    lastSeenAt: DateTimeString.nullable().openapi({ description: 'Last use (updated at most every 5 minutes).' }),
    expiresAt: DateTimeString.openapi({ description: 'The access ends then unless the device is used (extended daily, at most 365 days after pairing).' }),
    revokedAt: DateTimeString.nullable(),
    userAgent: z.string().nullable().openapi({ description: 'Browser of the last use.' }),
    pinLockedUntil: DateTimeString.nullable().openapi({
      description: 'While PIN entry on the device is locked after too many wrong PINs: until when (`POST …/unlock` lifts it); else null.',
    }),
  })
  .openapi('Device');

export type DeviceDto = z.infer<typeof DeviceDtoSchema>;

export const PairingCodeDtoSchema = z
  .object({
    id: z.string(),
    template: DeviceTemplateSchema,
    maxUses: z.number().int(),
    uses: z.number().int(),
    expiresAt: DateTimeString,
    createdAt: DateTimeString,
    createdBy: z.union([PersonRefSchema, z.null()]),
    deviceId: z
      .string()
      .nullable()
      .openapi({ description: '"Neu koppeln": the existing device this code moves to a new browser; null for codes that add devices.' }),
  })
  .openapi('DevicePairingCode', { description: 'An open pairing code; the code itself is shown only once, when it is created.' });

export type PairingCodeDto = z.infer<typeof PairingCodeDtoSchema>;

export const PairingCodeCreateSchema = z
  .object({
    device: DeviceTemplateInputSchema,
    maxUses: z.literal(1).optional().openapi({ description: 'Pairing codes are single-use; omit this field or send 1.' }),
    validMinutes: z
      .number()
      .int()
      .min(1)
      .max(SINGLE_USE_CODE_MINUTES)
      .optional()
      .openapi({
        description: `Validity in minutes, at most ${SINGLE_USE_CODE_MINUTES} (default).`,
      }),
  })
  .openapi('DevicePairingCodeCreateInput');

export type PairingCodeCreateInput = z.infer<typeof PairingCodeCreateSchema>;

export const PairingCodeCreatedSchema = z
  .object({
    code: z.string().openapi({ description: 'The code (`XXXX-XXXX`). Shown only in this answer; the server keeps an HMAC.', example: 'K7Q2-M9XD' }),
    url: z.string().openapi({ description: 'Pairing page with the code in the fragment (`/geraet#code=…`), absolute when the public URL is known.' }),
    qrSvg: z.string().openapi({ description: 'QR code of `url` as SVG markup.' }),
    pairingCode: PairingCodeDtoSchema,
  })
  .openapi('DevicePairingCodeCreated');

export type PairingCodeCreated = z.infer<typeof PairingCodeCreatedSchema>;

export const PairBrowserSchema = z.object({ device: DeviceTemplateInputSchema }).openapi('DevicePairBrowserInput');

export const PairBrowserResultSchema = z
  .object({ workspaceId: z.string(), device: DeviceDtoSchema })
  .openapi('DevicePairBrowserResult', { description: 'The new device; the answer sets its `cm-device` cookie.' });

export type PairBrowserResult = z.infer<typeof PairBrowserResultSchema>;

// ---------------------------------------------------------------------------
// Device mode of the browser (`GET /api/device`, hand-wired, not part of the v1 document)
// ---------------------------------------------------------------------------

/** Workspace settings a device reads (never the others). */
export const DEVICE_WORKSPACE_SETTINGS = ['timezone', 'statisticDayStartTime', 'currency', 'usePrices', 'contentLocales'] as const;

/** The operator signed in on the device: name and colour of the profile, never its member or the PIN. */
export const DeviceOperatorDtoSchema = z.object({
  profileId: z.string(),
  name: z.string(),
  color: z.string(),
  /** USER (staff without an account, USER members) or MANAGER (`manage`). */
  role: z.enum(OPERATOR_ROLES),
  /** The bar stores the profile on queue entries, bookings and audit entries. */
  attributed: z.boolean(),
  /** Inactivity lock of this device (its own value or the bar's default). */
  autoLockSeconds: z.number().int(),
  /** Seconds until the session ends without further activity (inactivity or the 12-hour maximum). */
  lockInSeconds: z.number().int(),
});

export type DeviceOperatorDto = z.infer<typeof DeviceOperatorDtoSchema>;

/**
 * What a paired browser needs to run the bar view: its device, the basics of its bar, the stations, the plan and the
 * operator.
 */
export const DeviceSessionDtoSchema = z.object({
  device: z.object({
    id: z.string(),
    name: z.string(),
    /** Effective tier, with the operator. */
    access: z.enum(DEVICE_ACCESS_LEVELS),
    baseAccess: z.enum(DEVICE_BASE_ACCESS),
    requireOperator: z.boolean(),
    stationIds: z.array(z.string()),
    groupMode: z.enum(STATION_GROUP_MODES),
    allowShowAll: z.boolean(),
    queueFilter: z.enum(QUEUE_FILTERS),
    language: z.enum(SUPPORTED_LOCALES).nullable(),
    theme: z.enum(DEVICE_THEMES).nullable(),
    keepAwake: z.boolean(),
    expiresAt: DateTimeString,
  }),
  workspace: z.object({
    id: z.string(),
    name: z.string(),
    image: z.string().optional(),
    setupCompletedAt: DateTimeString.nullable(),
    /** Public address of the bar's guest menus (`/m/{publicSlug}`), public anyway. */
    publicSlug: z.string().nullable(),
    settings: z.partialRecord(z.enum(DEVICE_WORKSPACE_SETTINGS), z.string().nullable()),
  }),
  stations: z.array(z.object({ id: z.string(), name: z.string(), color: z.string().nullable(), sortOrder: z.number().int(), groupCount: z.number().int() })),
  plan: z.object({
    status: z.enum(['ACTIVE', 'GRACE', 'READ_ONLY', 'SUSPENDED']),
    devicesIncluded: z.boolean(),
  }),
  showPoweredBy: z.literal(true).optional(),
  operator: DeviceOperatorDtoSchema.nullable(),
  /** Whether at least one profile can sign in on this device (the picker is offered then). */
  profilesAvailable: z.boolean(),
});

export type DeviceSessionDto = z.infer<typeof DeviceSessionDtoSchema>;

export const DevicePairSchema = z.object({ code: z.string().max(64) });

/** A profile in the picker of a device: name, colour and lock state only. */
export const DeviceProfileDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  /** Seconds until the profile's PIN lock ends, null while it is not locked for a while. */
  lockedForSeconds: z.number().int().nullable(),
  /** Locked after too many wrong PINs until a manager unlocks it (no countdown). */
  hardLocked: z.boolean(),
});

export type DeviceProfileDto = z.infer<typeof DeviceProfileDtoSchema>;

/** `GET /api/device/profiles`: the profiles of the picker and the PIN lock of the whole device. */
export const DeviceProfilesDtoSchema = z.object({
  profiles: z.array(DeviceProfileDtoSchema),
  /** Seconds until the device-wide PIN lock ends (too many wrong PINs on this device), null while there is none. */
  deviceLockedForSeconds: z.number().int().nullable(),
});

export type DeviceProfilesDto = z.infer<typeof DeviceProfilesDtoSchema>;

/** `POST /api/device/operator`. The PIN is checked against the bar's rules there; it is never logged. */
export const OperatorSignInSchema = z.object({ profileId: z.string().min(1).max(100), pin: z.string().max(64), managerOnly: z.boolean().optional() });

export const DeviceListQuerySchema = z.object({
  status: z
    .enum(['active', 'all'])
    .default('all')
    .openapi({ description: '`active`: only devices that are neither revoked nor expired; `all` (default) also the others.' }),
});

export const DeviceItemParams = WorkspaceIdParam.extend({ deviceId: z.string() });
export const PairingCodeItemParams = WorkspaceIdParam.extend({ codeId: z.string() });

/** Result of a revocation: how many devices or codes were revoked now (0 when they were not active any more). */
export const RevokeResultSchema = z
  .object({ count: z.number().int().openapi({ description: 'Number of devices or codes revoked by this call.' }) })
  .openapi('RevokeResult');

export type RevokeResult = z.infer<typeof RevokeResultSchema>;

export const devicesCollectionApiDoc = {
  basePath: '/workspaces/{workspaceId}/devices',
  operations: {
    GET: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_READ',
      summary: 'List devices',
      description: 'Paired bar devices of the workspace, active ones first, then by name. Revoked and expired devices stay listed (`status`).',
      params: WorkspaceIdParam,
      query: DeviceListQuerySchema,
      response: z.array(DeviceDtoSchema),
    },
  },
} satisfies ResourceApiDoc;

export const devicesItemApiDoc = {
  basePath: '/workspaces/{workspaceId}/devices/{deviceId}',
  operations: {
    PATCH: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_UPDATE',
      summary: 'Configure device',
      description: 'Renames or configures a device; omitted fields keep their value. The device reloads its configuration at once.',
      params: DeviceItemParams,
      body: DeviceUpdateSchema,
      response: DeviceDtoSchema,
      errorResponses: {
        400: 'A station does not belong to this workspace (`INVALID_REFERENCE`).',
        404: 'Device not found.',
        409: 'The device is revoked (`DEVICE_REVOKED`).',
      },
    },
    DELETE: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_UPDATE',
      summary: 'Revoke device',
      description:
        'Revokes the device at once: its next request and its open event streams end. The device stays listed as `revoked`, ' +
        'so its queue entries and bookings keep their origin. `count` is 0 when it was revoked already.',
      params: DeviceItemParams,
      response: RevokeResultSchema,
      errorResponses: { 404: 'Device not found.' },
    },
  },
} satisfies ResourceApiDoc;

export const devicesUnlockApiDoc = {
  basePath: '/workspaces/{workspaceId}/devices/{deviceId}/unlock',
  operations: {
    POST: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_UPDATE',
      summary: 'Lift PIN lock of device',
      description:
        'Lifts the PIN lock of a device ("PIN-Sperre aufheben") and resets its count of wrong PINs; its profile picker offers ' +
        'PIN entry again at once. The locks of single profiles stay (`POST …/profiles/{profileId}/unlock`).',
      params: DeviceItemParams,
      response: DeviceDtoSchema,
      errorResponses: { 404: 'Device not found.', 409: 'The device is revoked (`DEVICE_REVOKED`).' },
    },
  },
} satisfies ResourceApiDoc;

export const devicesRepairApiDoc = {
  basePath: '/workspaces/{workspaceId}/devices/{deviceId}/pairing-code',
  operations: {
    POST: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_UPDATE',
      summary: 'Create re-pairing code for device',
      description:
        `"Neu koppeln": a single-use code, valid ${SINGLE_USE_CODE_MINUTES} minutes, that moves this device to the browser that enters it. ` +
        'Name, stations and configuration stay; the device gets a new token, so the previous browser loses access when the code is used ' +
        '(until then it keeps working). Older open codes of this device are revoked. The code is returned only in this answer. ' +
        'Works for active and expired devices, not for revoked ones.',
      params: DeviceItemParams,
      response: PairingCodeCreatedSchema,
      errorResponses: {
        404: 'Device not found.',
        409: `The device is revoked (\`DEVICE_REVOKED\`), or the workspace already has ${MAX_OPEN_PAIRING_CODES} open codes (\`PAIRING_CODE_LIMIT_REACHED\`).`,
      },
    },
  },
} satisfies ResourceApiDoc;

export const devicesRevokeAllApiDoc = {
  basePath: '/workspaces/{workspaceId}/devices/revoke-all',
  operations: {
    POST: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_UPDATE',
      summary: 'Revoke all devices',
      description: 'Revokes every active device of the workspace ("alle Geräte abmelden"). Open pairing codes stay; revoke them separately.',
      params: WorkspaceIdParam,
      response: RevokeResultSchema,
    },
  },
} satisfies ResourceApiDoc;

export const devicePairingCodesApiDoc = {
  basePath: '/workspaces/{workspaceId}/devices/pairing-codes',
  operations: {
    GET: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_READ',
      summary: 'List open pairing codes',
      description: 'Pairing codes that are neither revoked, expired nor used up, newest first. The codes themselves are never shown again.',
      params: WorkspaceIdParam,
      response: z.array(PairingCodeDtoSchema),
    },
    POST: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_UPDATE',
      summary: 'Create pairing code',
      description:
        `Creates a single-use pairing code for one device, valid for up to ${SINGLE_USE_CODE_MINUTES} minutes. ` +
        `The code is returned only in this answer, with the pairing URL and its QR code. At most ${MAX_OPEN_PAIRING_CODES} open codes per workspace.`,
      params: WorkspaceIdParam,
      body: PairingCodeCreateSchema,
      response: PairingCodeCreatedSchema,
      errorResponses: {
        400: 'A station does not belong to this workspace (`INVALID_REFERENCE`).',
        409: `The workspace already has ${MAX_OPEN_PAIRING_CODES} open codes (\`PAIRING_CODE_LIMIT_REACHED\`).`,
      },
    },
  },
} satisfies ResourceApiDoc;

export const devicePairingCodeItemApiDoc = {
  basePath: '/workspaces/{workspaceId}/devices/pairing-codes/{codeId}',
  operations: {
    DELETE: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: 'DEVICES_UPDATE',
      summary: 'Revoke pairing code',
      description: 'Revokes an open pairing code; devices already paired with it stay. `count` is 0 when it was not open any more.',
      params: PairingCodeItemParams,
      response: RevokeResultSchema,
      errorResponses: { 404: 'Pairing code not found.' },
    },
  },
} satisfies ResourceApiDoc;

export const devicePairBrowserApiDoc = {
  basePath: '/workspaces/{workspaceId}/devices/pair-browser',
  operations: {
    POST: {
      roles: ['MANAGER'],
      tags: [ApiTags.devicesCore],
      permission: null,
      // Pairs the calling browser: a personal session only, never an API key.
      sessionOnly: true,
      summary: 'Pair this browser as a device',
      description:
        'Shortcut for a manager on a tablet: creates a single-use code internally, pairs the calling browser with it and ' +
        'sets its `cm-device` cookie. The client then signs the personal session out, so the browser works as the device.',
      params: WorkspaceIdParam,
      body: PairBrowserSchema,
      response: PairBrowserResultSchema,
      errorResponses: { 400: 'A station does not belong to this workspace (`INVALID_REFERENCE`).' },
    },
  },
} satisfies ResourceApiDoc;
