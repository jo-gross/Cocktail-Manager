/**
 * Zod schemas + ResourceApiDocs for the Ice resource (v1).
 * Pure module (zod + type-only enums) so scripts/generate-openapi.ts can import
 * it without pulling the Prisma runtime. Responses describe the clean public DTO
 * (see lib/api/dto/ices.ts), NOT the raw Prisma shape.
 */
import { z } from '@lib/openapi/zod';
import { WorkspaceIdParam } from '@lib/schemas/common';
import { LabelTranslationsSchema, TranslationKeySchema } from '@lib/schemas/translations';
import { ApiTags } from '@lib/openapi/tags';
import type { ResourceApiDoc } from '@lib/openapi/types';

/** Public ice DTO — no Prisma-isms and no `workspaceId` (implied by the path). */
export const IceDtoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
  })
  .openapi('Ice');

export type IceDto = z.infer<typeof IceDtoSchema>;

/** Optional per-language display-name overrides, keyed by language code. */
const TranslationsSchema = LabelTranslationsSchema.openapi({
  description: 'Optional display-name translations keyed by language code, e.g. { "en": "Crushed ice" }.',
});

export const IceCreateSchema = z
  .object({
    id: z.string().min(1).max(100).optional().openapi({ description: 'Optional client-supplied CUID.' }),
    name: TranslationKeySchema.max(100),
    translations: TranslationsSchema.optional(),
  })
  .openapi('IceCreateInput');

export const IceUpdateSchema = z
  .object({
    name: TranslationKeySchema.max(100),
    translations: TranslationsSchema.optional(),
  })
  .openapi('IceUpdateInput');

export const IceListQuerySchema = z.object({
  search: z.string().max(100).optional().openapi({ description: 'Case-insensitive name filter.' }),
});

export const IceItemParams = WorkspaceIdParam.extend({ iceId: z.string() });

export type IceCreateInput = z.infer<typeof IceCreateSchema>;
export type IceUpdateInput = z.infer<typeof IceUpdateSchema>;
export type IceListQuery = z.infer<typeof IceListQuerySchema>;

export const icesCollectionApiDoc = {
  basePath: '/workspaces/{workspaceId}/ice',
  operations: {
    GET: {
      roles: ['USER'],
      permission: 'ICE_READ',
      device: 'manage',
      tags: [ApiTags.iceCore],
      summary: 'List ice',
      description: 'List all ice of a workspace, optionally filtered by name.',
      params: WorkspaceIdParam,
      query: IceListQuerySchema,
      response: z.array(IceDtoSchema),
    },
    POST: {
      roles: ['MANAGER'],
      permission: 'ICE_CREATE',
      device: 'manage',
      tags: [ApiTags.iceCore],
      summary: 'Create ice',
      params: WorkspaceIdParam,
      body: IceCreateSchema,
      response: IceDtoSchema,
    },
  },
} satisfies ResourceApiDoc;

export const icesItemApiDoc = {
  basePath: '/workspaces/{workspaceId}/ice/{iceId}',
  operations: {
    GET: {
      roles: ['USER'],
      permission: 'ICE_READ',
      device: 'manage',
      tags: [ApiTags.iceCore],
      summary: 'Get ice',
      params: IceItemParams,
      response: IceDtoSchema,
      errorResponses: { 404: 'Ice not found.' },
    },
    PUT: {
      roles: ['MANAGER'],
      permission: 'ICE_UPDATE',
      device: 'manage',
      tags: [ApiTags.iceCore],
      summary: 'Update ice',
      params: IceItemParams,
      body: IceUpdateSchema,
      response: IceDtoSchema,
      errorResponses: { 404: 'Ice not found.' },
    },
    DELETE: {
      roles: ['ADMIN'],
      permission: 'ICE_DELETE',
      tags: [ApiTags.iceCore],
      summary: 'Delete ice',
      description: 'Deletes the ice; cocktails using it keep existing without ice.',
      params: IceItemParams,
      response: IceDtoSchema,
      errorResponses: { 404: 'Ice not found.' },
    },
  },
} satisfies ResourceApiDoc;
