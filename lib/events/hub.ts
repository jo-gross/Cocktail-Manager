/**
 * Fan-out of workspace events to the open event streams of this process.
 *
 * A `cm_events` notification names a workspace and a topic. For a state topic (`queue`) the hub loads that topic's
 * state for the workspace **once** and sends the same event to every open stream of the workspace. Loads of one
 * workspace and topic run one after another (events arrive in order) and coalesce: a burst of notifications during a
 * load causes one more load, not one per notification. A `device` notification only signals the streams of the named
 * device (or of every device of the workspace), which then re-check their access; an `operator` notification tells
 * them that the operator of their device changed. The listener connection exists only while at least one stream is
 * open.
 */
import { formatSseEvent } from '@lib/events/sse';
import { EVENTS_CHANNEL, STATE_TOPICS, parseWorkspaceEventNotification, type StateTopic } from '@lib/events/topics';
import { PgChannelListener, type PgChannelListenerOptions } from '@lib/events/listener';

/** Loads the current state of a topic for one workspace; the result is the event's `data`. */
export type TopicLoader = (workspaceId: string) => Promise<unknown>;

export interface EventStreamSink {
  workspaceId: string;
  /** Who opened the stream (e.g. `user:<id>`, `device:<id>`); the stream limit counts per principal and workspace. */
  principalKey: string;
  send: (chunk: string) => void;
  /** Set for streams of a bar device: `device` notifications for it call `onDeviceChanged`, `operator` ones `onOperatorChanged`. */
  deviceId?: string;
  onDeviceChanged?: () => void;
  onOperatorChanged?: () => void;
}

export interface WorkspaceEventHubOptions {
  loaders: Record<StateTopic, TopicLoader>;
  maxStreamsPerPrincipal?: number;
  heartbeatMs?: number;
  recheckMs?: number;
  /** Options for the `LISTEN` connection (tests pass their own connection string). */
  listener?: Partial<Omit<PgChannelListenerOptions, 'channel' | 'onNotification' | 'onReconnect'>>;
}

export const DEFAULT_MAX_STREAMS_PER_PRINCIPAL = 5;
export const DEFAULT_HEARTBEAT_MS = 25_000;
export const DEFAULT_RECHECK_MS = 60_000;

export type RegisterResult = { ok: true; unregister: () => void } | { ok: false; reason: 'TOO_MANY_STREAMS' };

export class WorkspaceEventHub {
  readonly listener: PgChannelListener;
  private readonly sinks = new Map<string, Set<EventStreamSink>>();
  private readonly chains = new Map<string, Promise<void>>();
  private readonly queued = new Set<string>();

  constructor(private options: WorkspaceEventHubOptions) {
    this.listener = new PgChannelListener({
      ...options.listener,
      channel: EVENTS_CHANNEL,
      onNotification: (payload) => this.handleNotification(payload),
      onReconnect: () => this.resyncAll(),
    });
  }

  get heartbeatMs(): number {
    return this.options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  }

  get recheckMs(): number {
    return this.options.recheckMs ?? DEFAULT_RECHECK_MS;
  }

  /** Overrides timings and limits (tests). */
  configure(options: Partial<Pick<WorkspaceEventHubOptions, 'maxStreamsPerPrincipal' | 'heartbeatMs' | 'recheckMs'>>) {
    this.options = { ...this.options, ...options };
  }

  /** Number of open streams (all workspaces, or one). */
  streamCount(workspaceId?: string): number {
    if (workspaceId) return this.sinks.get(workspaceId)?.size ?? 0;
    let count = 0;
    for (const set of this.sinks.values()) count += set.size;
    return count;
  }

  /** Adds a stream, starts listening if it is the first and sends the current state of every topic to it. */
  register(sink: EventStreamSink): RegisterResult {
    const set = this.sinks.get(sink.workspaceId) ?? new Set<EventStreamSink>();
    const limit = this.options.maxStreamsPerPrincipal ?? DEFAULT_MAX_STREAMS_PER_PRINCIPAL;
    const own = [...set].filter((other) => other.principalKey === sink.principalKey).length;
    if (own >= limit) return { ok: false, reason: 'TOO_MANY_STREAMS' };

    set.add(sink);
    this.sinks.set(sink.workspaceId, set);
    void this.listener.start();
    for (const topic of STATE_TOPICS) this.enqueue(sink.workspaceId, topic, [sink]);

    let registered = true;
    return {
      ok: true,
      unregister: () => {
        if (!registered) return;
        registered = false;
        set.delete(sink);
        if (set.size === 0 && this.sinks.get(sink.workspaceId) === set) this.sinks.delete(sink.workspaceId);
        if (this.sinks.size === 0) void this.listener.stop();
      },
    };
  }

  /** Handles a raw `cm_events` payload (exposed for tests). */
  handleNotification(payload: string | undefined): void {
    const notification = parseWorkspaceEventNotification(payload);
    if (!notification || !this.sinks.has(notification.workspaceId)) return;
    if (notification.topic === 'device') this.signalDevices(notification.workspaceId, notification.deviceId);
    else if (notification.topic === 'operator') this.signalOperators(notification.workspaceId, notification.deviceId);
    else this.broadcast(notification.workspaceId, notification.topic);
  }

  /** Tells the open streams of `deviceId` (`null`: of every device of the workspace) that their device changed. */
  signalDevices(workspaceId: string, deviceId: string | null): void {
    for (const sink of this.deviceSinks(workspaceId, deviceId)) sink.onDeviceChanged?.();
  }

  /** Tells the open streams of `deviceId` (`null`: of every device of the workspace) that their operator changed. */
  signalOperators(workspaceId: string, deviceId: string | null): void {
    for (const sink of this.deviceSinks(workspaceId, deviceId)) sink.onOperatorChanged?.();
  }

  private deviceSinks(workspaceId: string, deviceId: string | null): EventStreamSink[] {
    return [...(this.sinks.get(workspaceId) ?? [])].filter((sink) => sink.deviceId && (deviceId === null || sink.deviceId === deviceId));
  }

  /** Loads `topic` for the workspace once and sends it to all its open streams (coalesced). */
  broadcast(workspaceId: string, topic: StateTopic): void {
    const key = `${workspaceId}|${topic}`;
    if (this.queued.has(key)) return;
    this.queued.add(key);
    this.enqueue(workspaceId, topic, null, () => this.queued.delete(key));
  }

  /** Waits until all queued loads ran (tests). */
  async idle(): Promise<void> {
    while (this.chains.size > 0) await Promise.all([...this.chains.values()]);
  }

  /**
   * After a lost `LISTEN` connection: notifications may be missing, so every state is sent, every device re-checked
   * and every device reloads its operator.
   */
  private resyncAll() {
    for (const workspaceId of this.sinks.keys()) {
      for (const topic of STATE_TOPICS) this.broadcast(workspaceId, topic);
      this.signalDevices(workspaceId, null);
      this.signalOperators(workspaceId, null);
    }
  }

  /** Runs one load of `topic` after the previous ones of the workspace; `targets` null = every open stream then. */
  private enqueue(workspaceId: string, topic: StateTopic, targets: EventStreamSink[] | null, onStart?: () => void) {
    const key = `${workspaceId}|${topic}`;
    const run = async () => {
      onStart?.();
      const recipients = targets ?? [...(this.sinks.get(workspaceId) ?? [])];
      if (recipients.length === 0) return;
      try {
        const chunk = formatSseEvent(topic, await this.options.loaders[topic](workspaceId));
        const open = this.sinks.get(workspaceId);
        for (const sink of recipients) if (open?.has(sink)) sink.send(chunk);
      } catch (error) {
        console.error(`Could not load event topic ${topic}:`, error);
      }
    };
    const next = (this.chains.get(key) ?? Promise.resolve()).then(run);
    this.chains.set(key, next);
    void next.finally(() => {
      if (this.chains.get(key) === next) this.chains.delete(key);
    });
  }
}
