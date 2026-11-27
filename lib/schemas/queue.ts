/**
 * Zod schemas + ResourceApiDocs for the Queue resource (v1).
 * Pure module (zod + type-only enums) so scripts/generate-openapi.ts can import
 * it without pulling the Prisma runtime. Responses describe the clean public DTO
 * (see lib/api/dto/queue.ts), NOT the raw Prisma shape.
 *
 * Queue uses action-style paths (`/queue/add`, `/queue/remove`) mirrored 1:1
 * from the legacy handlers.
 */
import { z } from '@lib/openapi/zod';
import { WorkspaceIdParam, DateTimeString } from '@lib/schemas/common';
import { ApiTags } from '@lib/openapi/tags';
import type { ResourceApiDoc } from '@lib/openapi/types';

/** Lean cocktail reference embedded in a queue item — id + name only, no nesting. */
export const QueueCocktailRefSchema = z
  .object({
    id: z.string(),
    name: z.string(),
  })
  .openapi('QueueCocktailRef');

export const QUEUE_ACTOR_KINDS = ['user', 'profile', 'device'] as const;
export type QueueActorKind = (typeof QUEUE_ACTOR_KINDS)[number];

/**
 * Who queued or is making a queue item: `user` (a person with a session or the creator of an API key), `profile` (the
 * operator profile of a device, while the bar attributes profiles) or `device` (a paired bar device). Never contains
 * an email; bar devices never receive user ids (`id` of a `user` is then an opaque key per bar).
 */
export const QueueActorSchema = z
  .object({
    kind: z.enum(QUEUE_ACTOR_KINDS),
    id: z.string().openapi({
      description: 'Id of the user, profile or device. Bar devices receive an opaque key per workspace (`m_…`) instead of a user id, stable for grouping.',
    }),
    name: z.string().openapi({ description: 'Display name (empty when the user has none).' }),
    color: z.string().openapi({ description: 'Badge colour (`#rrggbb`), derived deterministically from the id.' }),
  })
  .openapi('QueueActor');

export type QueueActorDto = z.infer<typeof QueueActorSchema>;

/** A bar device as a target of queue items ("Für"): id and name only, nothing else of the device. */
export const QueueTargetDeviceSchema = z
  .object({
    id: z.string(),
    name: z.string(),
  })
  .openapi('QueueTargetDevice');

export type QueueTargetDeviceDto = z.infer<typeof QueueTargetDeviceSchema>;

/** Public queue item DTO — no Prisma-isms and no `workspaceId` (implied by the path). */
export const QueueItemDtoSchema = z
  .object({
    id: z.string(),
    cocktail: QueueCocktailRefSchema,
    notes: z.string().nullable(),
    inProgress: z.boolean(),
    createdAt: DateTimeString,
    // Unions instead of `.nullable()`: the generator drops `null` from nullable component references.
    origin: z.union([QueueActorSchema, z.null()]).openapi({ description: 'Who queued the item; null for the master key, removed users and older items.' }),
    inProgressBy: z.union([QueueActorSchema, z.null()]).openapi({ description: 'Who is making the item; null when it is not in progress.' }),
    inProgressAt: DateTimeString.nullable().openapi({ description: 'When the item was marked as in progress.' }),
    stationId: z
      .string()
      .optional()
      .openapi({ description: 'Station the item was queued for (see `GET /stations`). Only present when set: entries without a station omit it.' }),
    // Inline, not the `QueueTargetDevice` component: the generator would move this description onto the component.
    targetDevice: z.object({ id: z.string(), name: z.string() }).optional().openapi({
      description:
        'Bar device the item was queued for, instead of a station (revoked devices keep their name). Only present when set: entries without a target device omit it.',
    }),
  })
  .openapi('QueueItem');

export type QueueItemDto = z.infer<typeof QueueItemDtoSchema>;

export const MAX_QUEUE_ADD_AMOUNT = 50;
export const MAX_QUEUE_NOTES_LENGTH = 500;

export const QueueAddSchema = z
  .object({
    cocktailId: z.string().min(1).max(100),
    notes: z.string().max(MAX_QUEUE_NOTES_LENGTH).nullish().openapi({ description: 'Optional notes. Empty or "-" is treated as no notes.' }),
    amount: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_QUEUE_ADD_AMOUNT)
      .optional()
      .openapi({ description: `How many identical items to enqueue (default 1, at most ${MAX_QUEUE_ADD_AMOUNT}).` }),
    stationId: z
      .string()
      .min(1)
      .max(100)
      .nullable()
      .optional()
      .openapi({
        description:
          'Station to queue for (a station of this workspace, else 400 `INVALID_REFERENCE`); `null` = no target. ' +
          'Without `stationId` and `targetDeviceId` a bar device queues for its first station, everyone else for none.',
      }),
    targetDeviceId: z
      .string()
      .min(1)
      .max(100)
      .nullable()
      .optional()
      .openapi({
        description:
          'Bar device to queue for, instead of a station (see `GET /queue/targets`): a device of this workspace (else 400 `INVALID_REFERENCE`) ' +
          'that is neither revoked nor expired (else 400 `TARGET_DEVICE_INACTIVE`); `null` = no target. At most one of `stationId` and `targetDeviceId` may be set.',
      }),
  })
  .refine((input) => !(input.stationId && input.targetDeviceId), {
    message: 'Send at most one target: stationId or targetDeviceId',
    path: ['targetDeviceId'],
  })
  .openapi('QueueAddInput');

/** Optional exact queue entry for "done" and "reject" (statistics add, queue remove). */
export const QueueItemIdField = z
  .string()
  .min(1)
  .max(100)
  .optional()
  .openapi({
    description:
      'Consume exactly this queue item instead of the oldest matching one (`notes` is then ignored). ' +
      '404 when the item is gone, 409 `QUEUE_ITEM_MISMATCH` when it belongs to another cocktail.',
  });

export const QueueRemoveSchema = z
  .object({
    cocktailId: z.string().min(1).max(100),
    notes: z.string().max(MAX_QUEUE_NOTES_LENGTH).nullish().openapi({ description: 'Notes to match. Empty or "-" matches items without notes.' }),
    queueItemId: QueueItemIdField,
  })
  .openapi('QueueRemoveInput');

export const QueueUpdateSchema = z
  .object({
    inProgress: z.boolean().openapi({ description: 'Whether the queue item is currently being prepared.' }),
  })
  .openapi('QueueUpdateInput');

export const QueueItemParams = WorkspaceIdParam.extend({ queueItemId: z.string() });

/** A station as a target of queue items: id, name and colour (the bar's order). */
export const QueueTargetStationSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    color: z.string().nullable().openapi({ description: 'Colour from the fixed station palette (#rrggbb), or null for none.' }),
  })
  .openapi('QueueTargetStation');

/** Where new queue items can go ("Für"): the stations and the active bar devices of the workspace. */
export const QueueTargetsDtoSchema = z
  .object({
    stations: z.array(QueueTargetStationSchema).openapi({ description: 'Stations of the workspace in display order.' }),
    devices: z.array(QueueTargetDeviceSchema).openapi({ description: 'Bar devices that are neither revoked nor expired, by name.' }),
  })
  .openapi('QueueTargets');

export type QueueTargetsDto = z.infer<typeof QueueTargetsDtoSchema>;

export type QueueAddInput = z.infer<typeof QueueAddSchema>;
export type QueueRemoveInput = z.infer<typeof QueueRemoveSchema>;
export type QueueUpdateInput = z.infer<typeof QueueUpdateSchema>;

export const queueCollectionApiDoc = {
  basePath: '/workspaces/{workspaceId}/queue',
  operations: {
    GET: {
      roles: ['USER'],
      permission: 'QUEUE_READ',
      device: 'read',
      tags: [ApiTags.queueCore],
      summary: 'List queue',
      description:
        'List all cocktail queue items of a workspace, oldest first. The answer carries a weak `ETag`; ' +
        'send it as `If-None-Match` to get `304 Not Modified` without a body while nothing changed.',
      params: WorkspaceIdParam,
      headers: z.object({ 'if-none-match': z.string().optional().openapi({ description: 'ETag of the last answer.' }) }),
      response: z.array(QueueItemDtoSchema),
      notModified: true,
    },
  },
} satisfies ResourceApiDoc;

export const queueAddApiDoc = {
  basePath: '/workspaces/{workspaceId}/queue/add',
  operations: {
    POST: {
      roles: ['USER'],
      permission: 'QUEUE_CREATE',
      device: 'order',
      tags: [ApiTags.queueCore],
      summary: 'Add to queue',
      description:
        'Enqueue one or more identical cocktail queue items. The caller is recorded as their origin (API keys as their creator, bar devices as the device). ' +
        'The items go to the station `stationId` or the bar device `targetDeviceId` (see `GET /queue/targets`), or to no target.',
      params: WorkspaceIdParam,
      body: QueueAddSchema,
      response: z.array(QueueItemDtoSchema),
      errorResponses: {
        400: 'The cocktail, the station or the target device does not exist in this workspace, both targets were sent, or the target device is revoked or expired (`TARGET_DEVICE_INACTIVE`).',
      },
    },
  },
} satisfies ResourceApiDoc;

export const queueTargetsApiDoc = {
  basePath: '/workspaces/{workspaceId}/queue/targets',
  operations: {
    GET: {
      roles: ['USER'],
      permission: 'QUEUE_READ',
      device: 'order',
      tags: [ApiTags.queueCore],
      summary: 'List queue targets',
      description:
        'Where new queue items can go ("Für"): the stations of the workspace and its active bar devices (id and name only). ' +
        'Send one of them as `stationId` or `targetDeviceId` to `POST /queue/add`.',
      params: WorkspaceIdParam,
      response: QueueTargetsDtoSchema,
    },
  },
} satisfies ResourceApiDoc;

export const queueRemoveApiDoc = {
  basePath: '/workspaces/{workspaceId}/queue/remove',
  operations: {
    POST: {
      roles: ['USER'],
      permission: 'QUEUE_DELETE',
      device: 'bar',
      tags: [ApiTags.queueCore],
      summary: 'Remove from queue',
      description:
        'Atomically remove the oldest queue item matching the given cocktail and notes (concurrent calls each remove a different item), ' +
        'or exactly the item `queueItemId`.',
      params: WorkspaceIdParam,
      body: QueueRemoveSchema,
      response: QueueItemDtoSchema,
      errorResponses: { 404: 'No matching cocktail in queue, or the queue item is gone.', 409: 'The queue item belongs to another cocktail.' },
    },
  },
} satisfies ResourceApiDoc;

export const queueItemApiDoc = {
  basePath: '/workspaces/{workspaceId}/queue/{queueItemId}',
  operations: {
    PUT: {
      roles: ['USER'],
      permission: 'QUEUE_UPDATE',
      device: 'bar',
      tags: [ApiTags.queueCore],
      summary: 'Update queue item',
      description: 'Update the in-progress state of a queue item. `inProgress: true` records the caller as the one making it, `false` clears it.',
      params: QueueItemParams,
      body: QueueUpdateSchema,
      response: QueueItemDtoSchema,
      errorResponses: { 404: 'Queue item not found.' },
    },
  },
} satisfies ResourceApiDoc;
