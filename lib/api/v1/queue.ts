/**
 * v1 handler wiring for the queue: validated, typed ctx → shared controllers
 * (which return clean DTOs). Queue uses action-style paths (add/remove) mirrored
 * 1:1 from the legacy handlers, plus an item route for the in-progress update and
 * the targets ("Für") new items can go to.
 */
import { queueAddApiDoc, queueCollectionApiDoc, queueItemApiDoc, queueRemoveApiDoc, queueTargetsApiDoc } from '@lib/schemas/queue';
import { defineApiHandlers } from '@lib/openapi/apiDoc';
import { ok } from '@lib/http/responses';
import { etagMatches } from '@lib/queue/etag';
import * as queue from '@lib/api/controllers/queue';

export const collectionHandler = defineApiHandlers(queueCollectionApiDoc.operations, {
  GET: async ({ req, res, workspace }) => {
    const { items, etag } = await queue.loadQueueSnapshot(workspace.id);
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
  POST: ({ workspace, actor, device, body }) => queue.addToQueue(workspace, actor, device, body),
});

export const targetsHandler = defineApiHandlers(queueTargetsApiDoc.operations, {
  GET: ({ workspace }) => queue.listQueueTargets(workspace),
});

export const removeHandler = defineApiHandlers(queueRemoveApiDoc.operations, {
  POST: ({ workspace, body }) => queue.removeFromQueue(workspace, body),
});

export const itemHandler = defineApiHandlers(queueItemApiDoc.operations, {
  PUT: ({ workspace, actor, params, body }) => queue.updateQueueItem(workspace, actor, params.queueItemId, body),
});
