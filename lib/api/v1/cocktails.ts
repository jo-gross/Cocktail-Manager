/**
 * v1 handler wiring for cocktails: validated, typed ctx → shared controllers
 * (which return clean DTOs). The image endpoint serves binary bytes and the
 * export/import endpoints raw dumps, so they are hand-wired (outside
 * defineApiHandlers, which JSON-envelopes) and validate their input themselves.
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import HTTPMethod from 'http-method-enum';
import { withHttpMethods } from '@middleware/api/handleMethods';
import { withWorkspacePermission } from '@middleware/api/authenticationMiddleware';
import { fail } from '@lib/http/responses';
import { ApiError } from '@lib/http/ApiError';
import { getRequestApiKeyPermissions } from '@lib/http/requestAuth';
import { sendImage } from '@lib/images/imageResponse';
import {
  CocktailExportJsonSchema,
  CocktailExportPdfSchema,
  CocktailImportJsonSchema,
  cocktailsArchiveApiDoc,
  cocktailsAvailabilityApiDoc,
  cocktailsCheckApiDoc,
  cocktailsCloneApiDoc,
  cocktailsCollectionApiDoc,
  cocktailsExportJsonApiDoc,
  cocktailsExportPdfApiDoc,
  cocktailsImageApiDoc,
  cocktailsImportJsonApiDoc,
  cocktailsItemApiDoc,
  cocktailsUnarchiveApiDoc,
} from '@lib/schemas/cocktails';
import { defineApiHandlers } from '@lib/openapi/apiDoc';
import * as cocktails from '@lib/api/controllers/cocktails';
import * as cocktailsPorting from '@lib/api/controllers/cocktailsPorting';
import { EXPORT_STATUS_EXEMPTION, withStatusExemption } from '@lib/entitlements/statusGate';

export const collectionHandler = defineApiHandlers(cocktailsCollectionApiDoc.operations, {
  GET: ({ workspace, query }) => cocktails.listCocktails(workspace, query),
  POST: ({ workspace, user, body }) => cocktails.createCocktail(workspace, user, body),
});

export const itemHandler = defineApiHandlers(cocktailsItemApiDoc.operations, {
  GET: async ({ workspace, params }) => {
    const cocktail = await cocktails.getCocktail(workspace, params.cocktailId);
    if (!cocktail) throw new ApiError(404, 'NOT_FOUND', 'Cocktail not found');
    return cocktail;
  },
  PUT: ({ workspace, user, params, body }) => cocktails.updateCocktail(workspace, user, params.cocktailId, body),
  DELETE: ({ workspace, user, params }) => cocktails.deleteCocktail(workspace, user, params.cocktailId),
});

export const checkHandler = defineApiHandlers(cocktailsCheckApiDoc.operations, {
  GET: ({ workspace, query }) => cocktails.checkCocktail(workspace, query.name),
});

const imageSpec = cocktailsImageApiDoc.operations.GET;
export const imageHandler = withHttpMethods({
  [HTTPMethod.GET]: withWorkspacePermission(
    imageSpec.roles,
    imageSpec.permission,
    async (req: NextApiRequest, res: NextApiResponse, _user, workspace) => {
      const cocktailId = req.query.cocktailId;
      if (typeof cocktailId !== 'string' || cocktailId.length === 0) return res.status(400).json(fail('VALIDATION_ERROR', 'No cocktail id'));

      const image = await cocktails.getCocktailImage(workspace, cocktailId);
      if (!image) return res.status(404).json(fail('NOT_FOUND', 'No cocktail image found'));

      return sendImage(res, image);
    },
    { device: imageSpec.device },
  ),
});

export const cloneHandler = defineApiHandlers(cocktailsCloneApiDoc.operations, {
  POST: ({ workspace, user, params, body }) => cocktails.cloneCocktail(workspace, user, params.cocktailId, body.name),
});

export const archiveHandler = defineApiHandlers(cocktailsArchiveApiDoc.operations, {
  PUT: ({ workspace, user, params }) => cocktails.archiveCocktail(workspace, user, params.cocktailId, true),
});

export const unarchiveHandler = defineApiHandlers(cocktailsUnarchiveApiDoc.operations, {
  PUT: ({ workspace, user, params }) => cocktails.archiveCocktail(workspace, user, params.cocktailId, false),
});

export const availabilityHandler = defineApiHandlers(cocktailsAvailabilityApiDoc.operations, {
  PUT: ({ workspace, actor, params, body }) => cocktails.setCocktailAvailability(workspace, actor, params.cocktailId, body.unavailable),
});

// Export/import serve the raw legacy data-dump format (NOT the clean DTO envelope)
// so the export → import round-trip stays lossless. They are therefore hand-wired
// (roles/permission still single-sourced from the ApiDoc), validate their bodies
// themselves and write the controller results verbatim. Error bodies carry the
// legacy `message` (read by the import wizard) plus the v1 `error` envelope.

function sendInvalidBody(res: NextApiResponse, issues: unknown) {
  return res.status(400).json(cocktailsPorting.portingError('VALIDATION_ERROR', 'Invalid request body', { issues }));
}

const exportJsonSpec = cocktailsExportJsonApiDoc.operations.POST!;
const exportJsonRoutes = withHttpMethods({
  [HTTPMethod.POST]: withWorkspacePermission(
    exportJsonSpec.roles,
    exportJsonSpec.permission,
    async (req: NextApiRequest, res: NextApiResponse, _user, workspace) => {
      const parsed = CocktailExportJsonSchema.safeParse(req.body ?? {});
      if (!parsed.success) return sendInvalidBody(res, parsed.error.issues);
      const result = await cocktailsPorting.exportCocktailsJson(workspace, parsed.data.all ? 'all' : parsed.data.cocktailIds!);
      return res.status(result.status).json(result.body);
    },
  ),
});
// Exports stay available in a read-only or suspended workspace (docs/ENTITLEMENTS.md "Status").
export const exportJsonHandler = withStatusExemption(EXPORT_STATUS_EXEMPTION, exportJsonRoutes);

const exportPdfSpec = cocktailsExportPdfApiDoc.operations.POST!;
const exportPdfRoutes = withHttpMethods({
  [HTTPMethod.POST]: withWorkspacePermission(
    exportPdfSpec.roles,
    exportPdfSpec.permission,
    async (req: NextApiRequest, res: NextApiResponse, _user, workspace) => {
      const parsed = CocktailExportPdfSchema.safeParse(req.body ?? {});
      if (!parsed.success) return sendInvalidBody(res, parsed.error.issues);
      const result = await cocktailsPorting.exportCocktailsPdf(workspace, parsed.data);
      if (result.kind === 'error') return res.status(result.status).json(result.body);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="cocktails-export-${Date.now()}.pdf"`);
      res.setHeader('Content-Length', result.buffer.length.toString());
      return res.send(result.buffer);
    },
  ),
});
// Exports stay available in a read-only or suspended workspace (docs/ENTITLEMENTS.md "Status").
export const exportPdfHandler = withStatusExemption(EXPORT_STATUS_EXEMPTION, exportPdfRoutes);

const importJsonSpec = cocktailsImportJsonApiDoc.operations.POST!;
export const importJsonHandler = withHttpMethods({
  [HTTPMethod.POST]: withWorkspacePermission(
    importJsonSpec.roles,
    importJsonSpec.permission,
    async (req: NextApiRequest, res: NextApiResponse, user, workspace) => {
      const parsed = CocktailImportJsonSchema.safeParse(req.body ?? {});
      if (!parsed.success) return sendInvalidBody(res, parsed.error.issues);
      const result = await cocktailsPorting.importCocktailsJson(workspace, user, parsed.data, getRequestApiKeyPermissions(req));
      return res.status(result.status).json(result.body);
    },
  ),
});
