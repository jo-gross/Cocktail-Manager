/**
 * One dedicated `pg` connection per app process that `LISTEN`s on a channel (not from the Prisma pool: a pooled
 * connection would lose the subscription when it is handed back). It connects on `start()`, reconnects with
 * exponential backoff when the connection drops, and `UNLISTEN`s and disconnects on `stop()`.
 *
 * Needs a session-level connection: behind PgBouncer in transaction mode `LISTEN` does not work; clients then fall
 * back to polling.
 */
import { Client, type Notification } from 'pg';

export interface PgChannelListenerOptions {
  channel: string;
  onNotification: (payload: string | undefined) => void;
  /** Called after a reconnect (not the first connect): notifications may have been missed meanwhile. */
  onReconnect?: () => void;
  connectionString?: string;
  /** For tests. */
  createClient?: () => Client;
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

const DEFAULT_MIN_BACKOFF_MS = 1_000;
const DEFAULT_MAX_BACKOFF_MS = 30_000;

export class PgChannelListener {
  private client: Client | null = null;
  private wanted = false;
  private connecting: Promise<void> | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private backoffMs: number;
  private connectedOnce = false;

  constructor(private readonly options: PgChannelListenerOptions) {
    if (!/^[a-z_][a-z0-9_]*$/.test(options.channel)) throw new Error(`Invalid channel name: ${options.channel}`);
    this.backoffMs = options.minBackoffMs ?? DEFAULT_MIN_BACKOFF_MS;
  }

  /** Whether the connection is up and listening. */
  get listening(): boolean {
    return this.client != null && this.connecting == null;
  }

  /** Starts listening (idempotent). Resolves once the first attempt finished, successful or not. */
  start(): Promise<void> {
    this.wanted = true;
    if (this.connecting) return this.connecting;
    if (this.client || this.retryTimer) return Promise.resolve();
    return this.connect();
  }

  /** Stops listening and closes the connection (idempotent). */
  async stop(): Promise<void> {
    this.wanted = false;
    // A later start is a fresh subscription, not a reconnect after a loss.
    this.connectedOnce = false;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    // Detached synchronously, so a `start()` right after opens a new connection. A connect still in flight
    // ends itself when it sees `wanted` is false.
    const client = this.client;
    this.client = null;
    if (!client) return;
    client.removeAllListeners('notification');
    try {
      await client.query(`UNLISTEN ${this.options.channel}`);
    } catch {
      // The connection may already be gone.
    }
    await client.end().catch(() => undefined);
  }

  private connect(): Promise<void> {
    const client = this.options.createClient?.() ?? new Client({ connectionString: this.options.connectionString ?? process.env.DATABASE_URL });
    const onNotification = (message: Notification) => {
      if (message.channel === this.options.channel) this.options.onNotification(message.payload);
    };
    const onLost = (error?: Error) => {
      if (this.client !== client) return;
      this.client = null;
      if (error) console.error('Event listener connection lost:', error.message);
      client.removeAllListeners('notification');
      client.end().catch(() => undefined);
      this.scheduleReconnect();
    };

    this.connecting = (async () => {
      try {
        client.on('error', onLost);
        client.on('end', () => onLost());
        client.on('notification', onNotification);
        await client.connect();
        await client.query(`LISTEN ${this.options.channel}`);
        if (!this.wanted) {
          await client.end().catch(() => undefined);
          return;
        }
        this.client = client;
        this.backoffMs = this.options.minBackoffMs ?? DEFAULT_MIN_BACKOFF_MS;
        if (this.connectedOnce) this.options.onReconnect?.();
        this.connectedOnce = true;
      } catch (error) {
        console.error('Event listener could not connect:', (error as Error).message);
        client.removeAllListeners();
        client.on('error', () => undefined);
        await client.end().catch(() => undefined);
        this.scheduleReconnect();
      } finally {
        this.connecting = null;
      }
    })();
    return this.connecting;
  }

  private scheduleReconnect() {
    if (!this.wanted || this.retryTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, this.options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.wanted && !this.client) void this.connect();
    }, delay);
    this.retryTimer.unref?.();
  }
}
