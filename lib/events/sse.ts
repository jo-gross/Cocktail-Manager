/**
 * Server-Sent Events wire format (pure). One event is `event:` + `data:` lines and a blank line; comments start
 * with `:` and keep proxies from closing an idle connection.
 */

/** One event; `data` is serialised as JSON on a single line. */
export function formatSseEvent(event: string, data: unknown): string {
  if (!/^[\w.-]+$/.test(event)) throw new Error(`Invalid SSE event name: ${event}`);
  // JSON.stringify never emits raw line breaks, so the payload fits one `data:` line.
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** A comment line (heartbeat); line breaks are stripped. */
export function formatSseComment(text = ''): string {
  return `: ${text.replace(/[\r\n]+/g, ' ')}\n\n`;
}

/** Reconnect delay hint for `EventSource` (ms). */
export function formatSseRetry(ms: number): string {
  return `retry: ${Math.max(0, Math.round(ms))}\n\n`;
}
