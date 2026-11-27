/**
 * ResourceApiDoc for the live workspace event stream (Server-Sent Events). Pure module, see lib/schemas/queue.ts.
 */
import { WorkspaceIdParam } from '@lib/schemas/common';
import { ApiTags } from '@lib/openapi/tags';
import type { ResourceApiDoc } from '@lib/openapi/types';

export const workspaceEventsApiDoc = {
  basePath: '/workspaces/{workspaceId}/events',
  operations: {
    GET: {
      roles: ['USER'],
      permission: null,
      device: 'read',
      sessionOnly: true,
      tags: [ApiTags.eventsStream],
      summary: 'Live workspace events',
      description:
        'Server-Sent Events stream (`text/event-stream`) for the bar view, for session members and paired bar devices. Right ' +
        'after connecting and after every change it sends `event: queue` with `data: {"items": [QueueItem…], "etag": "W/…"}` ' +
        '(the same list and ETag as `GET /queue`). A comment line every 25 s keeps proxies from closing the connection. ' +
        'Access is re-checked every 60 s; a user whose session was signed out or revoked (`SESSION_REVOKED`) or expired ' +
        '(`SESSION_EXPIRED`), who is no longer a member (`ACCESS_REVOKED`) or whose workspace is suspended ' +
        '(`WORKSPACE_SUSPENDED`) gets `event: revoked` (`{"reason": …}`) and the stream ends. A device is re-checked at once ' +
        'when it is changed or revoked: a revoked or expired device gets `event: revoked` (`DEVICE_REVOKED`, `DEVICE_EXPIRED`, ' +
        'or the plan code `PLAN_FEATURE_MISSING`/`WORKSPACE_SUSPENDED`), a changed one `event: device` (`{"deviceId": …}`) to ' +
        'reload its configuration. Limits per app process (with several instances per instance): at most 5 open streams per ' +
        'user or device and workspace and 20 across all workspaces (`EVENT_STREAMS_PER_PRINCIPAL`), else 429 ' +
        '`TOO_MANY_STREAMS`; at most 2000 in total (`EVENT_STREAMS_MAX`), else 503 `STREAM_CAPACITY_REACHED`. Both carry ' +
        '`Retry-After`; the bar view polls `GET /queue` meanwhile. Devices receive member origins with an opaque `id` (see ' +
        '`GET /queue`). API keys keep polling `GET /queue` with `If-None-Match`.',
      params: WorkspaceIdParam,
      rawResponse: { contentTypes: ['text/event-stream'], description: 'Event stream; stays open until the client disconnects.' },
      errorResponses: {
        429: 'Too many open event streams for this user or device (in this workspace or in all).',
        503: 'This app process holds the most event streams it allows.',
      },
    },
  },
} satisfies ResourceApiDoc;
