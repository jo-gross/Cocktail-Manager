/**
 * v1 handler wiring for the operator profiles of bar devices: validated, typed ctx → shared controller (which returns
 * clean DTOs without PINs). Answers are never cached.
 */
import { ownProfileApiDoc, profileResetPinApiDoc, profilesCollectionApiDoc, profilesItemApiDoc, profileUnlockApiDoc } from '@lib/schemas/profiles';
import { defineApiHandlers } from '@lib/openapi/apiDoc';
import * as profiles from '@lib/api/controllers/profiles';

export const collectionHandler = defineApiHandlers(profilesCollectionApiDoc.operations, {
  GET: ({ workspace, query }) => profiles.listProfiles(workspace, query),
  POST: ({ workspace, user, body }) => profiles.createProfile(workspace, user, body),
});

export const itemHandler = defineApiHandlers(profilesItemApiDoc.operations, {
  PATCH: ({ workspace, user, params, body }) => profiles.updateProfile(workspace, user, params.profileId, body),
  DELETE: ({ workspace, user, params }) => profiles.archiveProfileById(workspace, user, params.profileId),
});

export const resetPinHandler = defineApiHandlers(profileResetPinApiDoc.operations, {
  POST: ({ workspace, user, params, body }) => profiles.resetProfilePin(workspace, user, params.profileId, body.pin),
});

export const unlockHandler = defineApiHandlers(profileUnlockApiDoc.operations, {
  POST: ({ workspace, user, params }) => profiles.unlockProfile(workspace, user, params.profileId),
});

export const ownProfileHandler = defineApiHandlers(ownProfileApiDoc.operations, {
  GET: ({ workspace, user }) => profiles.getOwnProfile(workspace, user),
  PUT: ({ workspace, user, body }) => profiles.setOwnProfile(workspace, user, body),
  DELETE: ({ workspace, user }) => profiles.removeOwnProfile(workspace, user),
});
