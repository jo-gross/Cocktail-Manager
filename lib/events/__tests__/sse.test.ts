import { describe, expect, it } from 'vitest';
import { formatSseComment, formatSseEvent, formatSseRetry } from '../sse';
import { parseWorkspaceEventNotification } from '../topics';

describe('SSE formatter', () => {
  it('writes one event with a single-line JSON data field', () => {
    expect(formatSseEvent('queue', { items: [{ notes: 'line1\nline2' }], etag: 'W/"x"' })).toBe(
      'event: queue\ndata: {"items":[{"notes":"line1\\nline2"}],"etag":"W/\\"x\\""}\n\n',
    );
  });

  it('rejects event names that would break the framing', () => {
    expect(() => formatSseEvent('queue\ndata: x', {})).toThrow();
    expect(() => formatSseEvent('', {})).toThrow();
  });

  it('writes comments and retry hints', () => {
    expect(formatSseComment('heartbeat')).toBe(': heartbeat\n\n');
    expect(formatSseComment('a\r\nb')).toBe(': a b\n\n');
    expect(formatSseRetry(3000)).toBe('retry: 3000\n\n');
  });
});

describe('cm_events payloads', () => {
  it('accepts known topics only', () => {
    expect(parseWorkspaceEventNotification('{"workspaceId":"w1","topic":"queue"}')).toEqual({ workspaceId: 'w1', topic: 'queue' });
    expect(parseWorkspaceEventNotification('{"workspaceId":"w1","topic":"future-topic"}')).toBeNull();
    expect(parseWorkspaceEventNotification('{"topic":"queue"}')).toBeNull();
    expect(parseWorkspaceEventNotification('not json')).toBeNull();
    expect(parseWorkspaceEventNotification(undefined)).toBeNull();
  });
});
