/**
 * v1 handler wiring for the management of bar devices: validated, typed ctx → shared controller (which returns clean
 * DTOs). "Pair this browser" sets the device cookie on its answer; answers with a code or a cookie are never cached.
 */
import {
  devicePairBrowserApiDoc,
  devicePairingCodeItemApiDoc,
  devicePairingCodesApiDoc,
  devicesCollectionApiDoc,
  devicesItemApiDoc,
  devicesRepairApiDoc,
  devicesRevokeAllApiDoc,
  devicesUnlockApiDoc,
  resolveDeviceTemplate,
} from '@lib/schemas/devices';
import { defineApiHandlers } from '@lib/openapi/apiDoc';
import { appendSetCookie, isSecureRequest } from '@lib/http/cookies';
import { assertIdsInWorkspace } from '@lib/api/scope';
import { serializeDeviceCookie } from '@lib/devices/cookie';
import { secondsUntil } from '@lib/devices/lifetime';
import { pairBrowser } from '@lib/devices/pairing';
import prisma from '../../../prisma/prisma';
import * as devices from '@lib/api/controllers/devices';

export const collectionHandler = defineApiHandlers(devicesCollectionApiDoc.operations, {
  GET: ({ workspace, query }) => devices.listDevices(workspace, query),
});

export const itemHandler = defineApiHandlers(devicesItemApiDoc.operations, {
  PATCH: ({ workspace, user, params, body }) => devices.updateDevice(workspace, user, params.deviceId, body),
  DELETE: ({ workspace, user, params }) => devices.revokeDevice(workspace, user, params.deviceId),
});

export const unlockHandler = defineApiHandlers(devicesUnlockApiDoc.operations, {
  POST: ({ workspace, user, params }) => devices.unlockDevicePin(workspace, user, params.deviceId),
});

export const repairCodeHandler = defineApiHandlers(devicesRepairApiDoc.operations, {
  POST: ({ req, res, workspace, user, params }) => {
    // The answer carries the code itself.
    res.setHeader('Cache-Control', 'no-store');
    return devices.createRepairCode(req, workspace, user, params.deviceId);
  },
});

export const revokeAllHandler = defineApiHandlers(devicesRevokeAllApiDoc.operations, {
  POST: ({ workspace, user }) => devices.revokeAllDevices(workspace, user),
});

export const pairingCodesHandler = defineApiHandlers(devicePairingCodesApiDoc.operations, {
  GET: ({ workspace }) => devices.listPairingCodes(workspace),
  POST: ({ req, res, workspace, user, body }) => {
    // The answer carries the code itself.
    res.setHeader('Cache-Control', 'no-store');
    return devices.createPairingCode(req, workspace, user, body);
  },
});

export const pairingCodeItemHandler = defineApiHandlers(devicePairingCodeItemApiDoc.operations, {
  DELETE: ({ workspace, user, params }) => devices.revokePairingCode(workspace, user, params.codeId),
});

export const pairBrowserHandler = defineApiHandlers(devicePairBrowserApiDoc.operations, {
  POST: async ({ req, res, workspace, user, body }) => {
    const template = resolveDeviceTemplate(body.device);
    await assertIdsInWorkspace(prisma, workspace.id, { station: template.stationIds });
    const now = new Date();
    const paired = await pairBrowser(req, workspace.id, user.id, template, now);
    appendSetCookie(res, serializeDeviceCookie(paired.token, secondsUntil(paired.expiresAt, now), isSecureRequest(req)));
    res.setHeader('Cache-Control', 'no-store');
    return { workspaceId: workspace.id, device: await devices.loadDeviceDto(workspace.id, paired.deviceId) };
  },
});
