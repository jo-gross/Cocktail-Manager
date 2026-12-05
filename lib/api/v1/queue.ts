/**
 * v1 handler wiring for the queue: validated, typed ctx → shared controllers
 * (which return clean DTOs). Queue uses action-style paths (add/remove) mirrored
 * 1:1 from the legacy handlers, plus an item route for the in-progress update and
 * the targets ("Für") new items can go to. Bar devices receive members under an opaque key (lib/queue/deviceView.ts).
 */
import { queueAddApiDoc, queueCollectionApiDoc, queueItemApiDoc, queueRemoveApiDoc, queueTargetsApiDoc } from '@lib/schemas/queue';
import { defineApiHandlers } from '@lib/openapi/apiDoc';
import { ok } from '@lib/http/responses';
import { etagMatches } from '@lib/queue/etag';
import * as queue from '@lib/api/controllers/queue';
import { queueItemForDevice, queueItemsForDevice, queueSnapshotForDevice } from '@lib/queue/deviceView';

export const collectionHandler = defineApiHandlers(queueCollectionApiDoc.operations, {
  GET: async ({ req, res, workspace, device }) => {
    const snapshot = await queue.loadQueueSnapshot(workspace.id);
    const { items, etag } = device ? queueSnapshotForDevice(workspace.id, snapshot) : snapshot;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (etagMatches(req.headers['if-none-match'], etag)) {
      res.statusCode = 304;
      res.end();
      return undefined;
    }
    // Sent directly: `res.json` would replace the ETag with Next's hash of the body.
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(ok(items)));
    return undefined;
  },
});

export const addHandler = defineApiHandlers(queueAddApiDoc.operations, {
  POST: async ({ workspace, actor, device, body }) => {
    const items = await queue.addToQueue(workspace, actor, device, body);
    return device ? queueItemsForDevice(workspace.id, items) : items;
  },
});

export const targetsHandler = defineApiHandlers(queueTargetsApiDoc.operations, {
  GET: ({ workspace }) => queue.listQueueTargets(workspace),
});

export const removeHandler = defineApiHandlers(queueRemoveApiDoc.operations, {
  POST: async ({ workspace, device, body }) => {
    const item = await queue.removeFromQueue(workspace, body);
    return device ? queueItemForDevice(workspace.id, item) : item;
  },
});

export const itemHandler = defineApiHandlers(queueItemApiDoc.operations, {
  PUT: async ({ workspace, actor, device, params, body }) => {
    const item = await queue.updateQueueItem(workspace, actor, params.queueItemId, body);
    return device ? queueItemForDevice(workspace.id, item) : item;
  },
});
