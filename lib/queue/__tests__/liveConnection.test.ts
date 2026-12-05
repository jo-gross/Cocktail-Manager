import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  QUEUE_POLL_INTERVAL_MS,
  QUEUE_STREAM_OPEN_TIMEOUT_MS,
  QUEUE_STREAM_RETRY_MS,
  QUEUE_STREAM_RECONCILE_MS,
  startLiveQueue,
  type EventSourceLike,
} from '../liveConnection';

class FakeEventSource implements EventSourceLike {
  readyState = 0;
  closed = false;
  onerror: ((event: Event) => void) | null = null;
  private listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>();

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  emit(type: string, data: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
  fail(closed = false) {
    if (closed) this.readyState = 2;
    this.onerror?.(new Event('error'));
  }
}

function setup(random = 0.5) {
  const sources: FakeEventSource[] = [];
  const refresh = vi.fn();
  const apply = vi.fn();
  const stop = startLiveQueue({
    url: '/events',
    refresh,
    apply,
    random: () => random,
    createEventSource: () => {
      const source = new FakeEventSource();
      sources.push(source);
      return source;
    },
  });
  return { sources, refresh, apply, stop };
}

const snapshot = (etag: string) => ({ items: [], etag });

describe('startLiveQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('follows stream events and reconciles when an open stream goes silent', () => {
    const { sources, refresh, apply, stop } = setup();
    expect(refresh).toHaveBeenCalledTimes(1);
    sources[0].emit('queue', snapshot('a'));
    vi.advanceTimersByTime(QUEUE_STREAM_RECONCILE_MS - 1);
    expect(apply).toHaveBeenCalledWith(snapshot('a'));
    expect(refresh).toHaveBeenCalledTimes(1);
    sources[0].emit('queue', snapshot('b'));
    vi.advanceTimersByTime(QUEUE_STREAM_RECONCILE_MS - 1);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(sources).toHaveLength(1);
    stop();
    expect(sources[0].closed).toBe(true);
  });

  it('polls when the first event does not arrive within 5 s', () => {
    const { sources, refresh } = setup();
    vi.advanceTimersByTime(QUEUE_STREAM_OPEN_TIMEOUT_MS);
    expect(sources[0].closed).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(3 * QUEUE_POLL_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(5);
  });

  it('polls after a closed stream or three errors in a row', () => {
    const closed = setup();
    closed.sources[0].fail(true);
    expect(closed.refresh).toHaveBeenCalledTimes(2);
    closed.stop();

    const flaky = setup();
    flaky.sources[0].emit('queue', snapshot('a'));
    flaky.sources[0].fail();
    flaky.sources[0].emit('queue', snapshot('b'));
    flaky.sources[0].fail();
    flaky.sources[0].fail();
    expect(flaky.sources[0].closed).toBe(false);
    flaky.sources[0].fail();
    expect(flaky.sources[0].closed).toBe(true);
    expect(flaky.refresh).toHaveBeenCalledTimes(2);
    flaky.stop();
  });

  it('polls when the server refuses the stream (429 TOO_MANY_STREAMS, 503 STREAM_CAPACITY_REACHED) and tries again later', () => {
    // A browser's EventSource closes on any answer other than 200 and reports one error.
    const { sources, refresh } = setup();
    sources[0].fail(true);
    expect(sources[0].closed).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(2 * QUEUE_POLL_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(QUEUE_STREAM_RETRY_MS);
    expect(sources).toHaveLength(2);
  });

  it('retries the stream about every 60 s with jitter and slows polling once it delivers', () => {
    const { sources, refresh, apply } = setup(0); // jitter 0 → 0.8 × 60 s
    sources[0].fail(true);
    vi.advanceTimersByTime(0.8 * QUEUE_STREAM_RETRY_MS - 1);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sources).toHaveLength(2);

    // The retry fails as well: polling goes on, the next retry is scheduled.
    sources[1].fail(true);
    vi.advanceTimersByTime(0.8 * QUEUE_STREAM_RETRY_MS);
    expect(sources).toHaveLength(3);

    sources[2].emit('queue', snapshot('c'));
    expect(apply).toHaveBeenLastCalledWith(snapshot('c'));
    const polls = refresh.mock.calls.length;
    vi.advanceTimersByTime(QUEUE_STREAM_RECONCILE_MS - 1);
    expect(refresh).toHaveBeenCalledTimes(polls);
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(polls + 1);
    expect(sources).toHaveLength(3);
  });

  it('keeps the retry delay within ±20 %', () => {
    const late = setup(1);
    late.sources[0].fail(true);
    vi.advanceTimersByTime(1.2 * QUEUE_STREAM_RETRY_MS - 1);
    expect(late.sources).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(late.sources).toHaveLength(2);
    late.stop();
  });

  it('ignores events of a stream it already gave up', () => {
    const { sources, apply, stop } = setup();
    vi.advanceTimersByTime(QUEUE_STREAM_OPEN_TIMEOUT_MS);
    sources[0].emit('queue', snapshot('late'));
    expect(apply).not.toHaveBeenCalled();
    stop();
  });

  it('stops everything when access is revoked', () => {
    const { sources, refresh } = setup();
    sources[0].emit('queue', snapshot('a'));
    sources[0].emit('revoked', { reason: 'ACCESS_REVOKED' });
    vi.advanceTimersByTime(10 * QUEUE_STREAM_RETRY_MS);
    expect(sources[0].closed).toBe(true);
    expect(sources).toHaveLength(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('polls without retries when the browser has no EventSource', () => {
    const refresh = vi.fn();
    const stop = startLiveQueue({ url: '/events', refresh, apply: vi.fn(), createEventSource: null });
    vi.advanceTimersByTime(2 * QUEUE_STREAM_RETRY_MS);
    expect(refresh).toHaveBeenCalledTimes(2 + (2 * QUEUE_STREAM_RETRY_MS) / QUEUE_POLL_INTERVAL_MS);
    stop();
  });
});
