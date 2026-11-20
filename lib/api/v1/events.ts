/**
 * v1 handler wiring for the live workspace event stream (session members only for now; bar devices follow with their
 * own principal).
 */
import { workspaceEventsApiDoc } from '@lib/schemas/events';
import { defineApiHandlers } from '@lib/openapi/apiDoc';
import { serveWorkspaceEventStream, sessionStreamPrincipal } from '@lib/events/stream';

export const workspaceEventsHandler = defineApiHandlers(workspaceEventsApiDoc.operations, {
  GET: ({ req, res, user, workspace }) => serveWorkspaceEventStream(req, res, workspace.id, sessionStreamPrincipal(user.id, workspace.id)),
});
