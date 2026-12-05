/**
 * Keeps the bar queue current (browser, framework-free): one `EventSource` on the workspace event stream, with
 * polling as fallback.
 *
 * - The stream counts as working once its first `queue` event arrives.
 * - No event within 5 s, a closed stream or 3 errors in a row: poll every 5 s instead.
 * - While polling, try the stream again about every 60 s (±20 % jitter, so tablets do not retry in step); polling
 *   slows as soon as the new stream delivers: a conditional GET after 15 s of queue silence also catches missed events
 *   while the stream itself remains open.
 * - `revoked` (access withdrawn) ends everything: polling and retries would fail as well. Its reason goes to
 *   `onRevoked` (a bar device then re-checks itself).
 * - `device` (the configuration of this bar device changed) calls `onDeviceChanged`, `operator` (its operator signed in,
 *   locked or ended) `onOperatorChanged`.
 */
import type { QueueSnapshot } from '@lib/network/queue';

export const QUEUE_POLL_INTERVAL_MS = 5_000;
export const QUEUE_STREAM_OPEN_TIMEOUT_MS = 5_000;
export const QUEUE_STREAM_RETRY_MS = 60_000;
export const QUEUE_STREAM_RECONCILE_MS = 15_000;
const MAX_STREAM_ERRORS = 3;

/** The parts of `EventSource` used here (replaceable in tests). */
export interface EventSourceLike {
  readyState: number;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
}

export interface LiveQueueOptions {
  url: string;
  /** Loads the queue once (conditional GET); called at start and while polling. */
  refresh: () => void | Promise<void>;
  /** Applies a snapshot from the stream. */
  apply: (snapshot: QueueSnapshot) => void;
  /** Defaults to the browser's `EventSource`; without one the queue is polled. */
  createEventSource?: ((url: string) => EventSourceLike) | null;
  random?: () => number;
  /** The stream ended with `event: revoked` (`reason` e.g. `ACCESS_REVOKED`, `DEVICE_REVOKED`). */
  onRevoked?: (reason: string) => void;
  /** `event: device`: the configuration of this bar device changed. */
  onDeviceChanged?: () => void;
  /** `event: operator`: the operator of this bar device changed. */
  onOperatorChanged?: () => void;
}

function revokedReason(data: string | undefined): string {
  try {
    const reason = (JSON.parse(data ?? '{}') as { reason?: unknown }).reason;
    return typeof reason === 'string' ? reason : 'ACCESS_REVOKED';
  } catch {
    return 'ACCESS_REVOKED';
  }
}

const CLOSED = 2;

/** Starts keeping the queue current; returns the function that stops it. */
export function startLiveQueue(options: LiveQueueOptions): () => void {
  const createEventSource =
    options.createEventSource !== undefined
      ? options.createEventSource
      : typeof EventSource === 'undefined'
        ? null
        : (url: string) => new EventSource(url) as unknown as EventSourceLike;
  const random = options.random ?? Math.random;

  let stopped = false;
  let source: EventSourceLike | null = null;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let reconcileTimer: ReturnType<typeof setInterval> | undefined;

  const stopPolling = () => {
    clearInterval(pollTimer);
    pollTimer = undefined;
  };

  const stop = () => {
    stopped = true;
    source?.close();
    source = null;
    stopPolling();
    clearTimeout(openTimer);
    clearTimeout(retryTimer);
    clearInterval(reconcileTimer);
  };

  const fallBack = () => {
    if (stopped) return;
    source?.close();
    source = null;
    clearTimeout(openTimer);
    clearInterval(reconcileTimer);
    if (!pollTimer) {
      void options.refresh();
      pollTimer = setInterval(() => void options.refresh(), QUEUE_POLL_INTERVAL_MS);
    }
    if (!retryTimer && createEventSource) {
      retryTimer = setTimeout(
        () => {
          retryTimer = undefined;
          connect();
        },
        QUEUE_STREAM_RETRY_MS * (0.8 + random() * 0.4),
      );
    }
  };

  function connect() {
    if (stopped || !createEventSource) return;
    const stream = createEventSource(options.url);
    source = stream;
    let received = false;
    let errors = 0;
    openTimer = setTimeout(() => {
      if (source === stream && !received) fallBack();
    }, QUEUE_STREAM_OPEN_TIMEOUT_MS);
    stream.addEventListener('queue', (event) => {
      if (source !== stream) return;
      try {
        options.apply(JSON.parse(event.data) as QueueSnapshot);
      } catch (error) {
        console.error('Invalid queue event', error);
        return;
      }
      if (!received) {
        received = true;
        clearTimeout(openTimer);
        stopPolling();
      }
      errors = 0;
      clearInterval(reconcileTimer);
      reconcileTimer = setInterval(() => void options.refresh(), QUEUE_STREAM_RECONCILE_MS);
    });
    stream.addEventListener('revoked', (event) => {
      if (source !== stream) return;
      stop();
      options.onRevoked?.(revokedReason(event.data));
    });
    stream.addEventListener('device', () => {
      if (source === stream) options.onDeviceChanged?.();
    });
    stream.addEventListener('operator', () => {
      if (source === stream) options.onOperatorChanged?.();
    });
    stream.onerror = () => {
      if (source !== stream) return;
      errors++;
      if (stream.readyState === CLOSED || errors >= MAX_STREAM_ERRORS) fallBack();
    };
  }

  void options.refresh();
  if (createEventSource) connect();
  else fallBack();
  return stop;
}
