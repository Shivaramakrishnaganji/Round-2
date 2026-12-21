import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { RealtimeEvent } from '../types.js';

export type EventSubscriber = (event: RealtimeEvent) => void;

const EXTEND_LEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
end
return 0
`;

export class PubSubBus {
  public readonly mode: 'redis' | 'memory';
  private readonly instanceId: string;
  private readonly emitter = new EventEmitter();
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  public cmdClient: Redis | null = null;
  private readonly channel = 'krikbuzz:realtime:events';

  constructor(redisUrl: string, instanceId: string) {
    this.instanceId = instanceId;
    this.emitter.setMaxListeners(500);

    if (redisUrl) {
      this.mode = 'redis';
      this.pubClient = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
      this.subClient = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
      this.cmdClient = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    } else {
      this.mode = 'memory';
    }
  }

  async init(): Promise<void> {
    if (this.mode !== 'redis' || !this.pubClient || !this.subClient || !this.cmdClient) {
      return;
    }

    await Promise.all([
      this.pubClient.connect(),
      this.subClient.connect(),
      this.cmdClient.connect(),
    ]);

    this.subClient.on('message', (channel, message) => {
      if (channel !== this.channel) return;
      try {
        const parsed = JSON.parse(message) as RealtimeEvent;
        this.emitter.emit('event', parsed);
      } catch {
        // Ignore malformed payload
      }
    });

    await this.subClient.subscribe(this.channel);
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
    await Promise.all([
      this.pubClient?.quit().catch(() => {}),
      this.subClient?.quit().catch(() => {}),
      this.cmdClient?.quit().catch(() => {}),
    ]);
  }

  async ping(): Promise<boolean> {
    if (this.mode !== 'redis' || !this.cmdClient) return true;
    try {
      const res = await this.cmdClient.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  subscribe(handler: EventSubscriber): () => void {
    this.emitter.on('event', handler);
    return () => {
      this.emitter.off('event', handler);
    };
  }

  async publish(event: RealtimeEvent): Promise<void> {
    if (this.mode === 'redis' && this.pubClient) {
      await this.pubClient.publish(this.channel, JSON.stringify(event));
      return;
    }
    this.emitter.emit('event', event);
  }

  async tryAcquireSimulatorLease(matchId: string, ttlMs: number): Promise<boolean> {
    if (this.mode !== 'redis' || !this.cmdClient) {
      return true;
    }
    const key = `krikbuzz:sim:leader:${matchId}`;
    try {
      const extended = await this.cmdClient.eval(
        EXTEND_LEASE_LUA,
        1,
        key,
        this.instanceId,
        String(ttlMs)
      );
      if (Number(extended) === 1) return true;

      const acquired = await this.cmdClient.set(key, this.instanceId, 'PX', ttlMs, 'NX');
      return acquired === 'OK';
    } catch {
      return false;
    }
  }
}
