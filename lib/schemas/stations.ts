/**
 * Zod schemas + ResourceApiDocs for bar stations (v1). Pure module (zod + type-only enums) so
 * scripts/generate-openapi.ts can import it without pulling the Prisma runtime.
 *
 * A station is a work area of the bar ("Tresen", "Tiki", …). Card groups are assigned to stations through the
 * cards API (`stationIds` per group); the bartender view highlights or filters by them.
 */
import { z } from '@lib/openapi/zod';
import { ApiTags } from '@lib/openapi/tags';
import { WorkspaceIdParam, DeletionResult } from '@lib/schemas/common';
import { STATION_COLOR_VALUES } from '@lib/stations/palette';
import { MAX_STATION_NAME_LENGTH, MAX_STATIONS } from '@lib/stations/stationRules';
import type { ResourceApiDoc } from '@lib/openapi/types';

const StationColorSchema = z
  .enum(STATION_COLOR_VALUES)
  .nullable()
  .openapi({ description: 'Colour from the fixed station palette (#rrggbb), or null for none.', example: STATION_COLOR_VALUES[0] });

const StationNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_STATION_NAME_LENGTH)
  .openapi({ description: `Name, unique per workspace ignoring case (1–${MAX_STATION_NAME_LENGTH} characters).`, example: 'Tresen' });

export const StationDtoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    color: z.string().nullable().openapi({ description: 'Colour from the fixed station palette (#rrggbb), or null for none.' }),
    sortOrder: z.number().int().openapi({ description: 'Position in the station list, starting at 0.' }),
    groupCount: z.number().int().openapi({ description: 'Number of card groups assigned to the station.' }),
  })
  .openapi('Station');

export type StationDto = z.infer<typeof StationDtoSchema>;

export const StationCreateSchema = z
  .object({
    name: StationNameSchema,
    color: StationColorSchema.optional(),
  })
  .openapi('StationCreateInput');

export const StationUpdateSchema = z
  .object({
    name: StationNameSchema.optional(),
    color: StationColorSchema.optional(),
    sortOrder: z
      .number()
      .int()
      .min(0)
      .max(MAX_STATIONS - 1)
      .optional()
      .openapi({ description: 'New position in the station list (0 = first); the other stations move up or down accordingly.' }),
  })
  .openapi('StationUpdateInput');

export const StationItemParams = WorkspaceIdParam.extend({ stationId: z.string() });

export type StationCreateInput = z.infer<typeof StationCreateSchema>;
export type StationUpdateInput = z.infer<typeof StationUpdateSchema>;

export const stationsCollectionApiDoc = {
  basePath: '/workspaces/{workspaceId}/stations',
  operations: {
    GET: {
      roles: ['USER'],
      permission: 'STATIONS_READ',
      device: 'read',
      tags: [ApiTags.stationsCore],
      summary: 'List stations',
      description: 'Lists the stations of a workspace in display order.',
      params: WorkspaceIdParam,
      response: z.array(StationDtoSchema),
    },
    POST: {
      roles: ['MANAGER'],
      permission: 'STATIONS_UPDATE',
      device: 'manage',
      tags: [ApiTags.stationsCore],
      summary: 'Create station',
      description: `Creates a station at the end of the list. A workspace has at most ${MAX_STATIONS} stations.`,
      params: WorkspaceIdParam,
      body: StationCreateSchema,
      response: StationDtoSchema,
      errorResponses: {
        409: `STATION_NAME_TAKEN: a station with this name exists (case is ignored). STATION_LIMIT_REACHED: the workspace already has ${MAX_STATIONS} stations.`,
      },
    },
  },
} satisfies ResourceApiDoc;

export const stationsItemApiDoc = {
  basePath: '/workspaces/{workspaceId}/stations/{stationId}',
  operations: {
    PATCH: {
      roles: ['MANAGER'],
      permission: 'STATIONS_UPDATE',
      device: 'manage',
      tags: [ApiTags.stationsCore],
      summary: 'Update station',
      description: 'Renames, recolours or moves a station. Omitted fields keep their value.',
      params: StationItemParams,
      body: StationUpdateSchema,
      response: StationDtoSchema,
      errorResponses: { 404: 'Station not found.', 409: 'STATION_NAME_TAKEN: a station with this name exists (case is ignored).' },
    },
    DELETE: {
      roles: ['MANAGER'],
      permission: 'STATIONS_UPDATE',
      device: 'manage',
      tags: [ApiTags.stationsCore],
      summary: 'Delete station',
      description: 'Deletes the station and removes it from all card groups. The groups themselves stay.',
      params: StationItemParams,
      response: DeletionResult,
      errorResponses: { 404: 'Station not found.' },
    },
  },
} satisfies ResourceApiDoc;
