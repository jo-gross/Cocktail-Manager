/**
 * v1 handler wiring for the live workspace event stream: session members and bar devices (tier `read`); API keys keep
 * polling `GET /queue`.
 */
import { workspaceEventsApiDoc } from '@lib/schemas/events';
import { defineApiHandlers } from '@lib/openapi/apiDoc';
import { deviceStreamPrincipal, serveWorkspaceEventStream, sessionStreamPrincipal } from '@lib/events/stream';
import { getRequestSessionId } from '@lib/http/requestAuth';

export const workspaceEventsHandler = defineApiHandlers(workspaceEventsApiDoc.operations, {
  GET: ({ req, res, user, device, workspace }) =>
    serveWorkspaceEventStream(
      req,
      res,
      workspace.id,
      device
        ? deviceStreamPrincipal(req, device.deviceId, workspace.id, device.baseAccess === 'LOCKED')
        : sessionStreamPrincipal(req, user.id, workspace.id, getRequestSessionId(req)),
    ),
});
