import crypto from 'node:crypto';
import type { Redis } from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
  token?: string;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2]) or now
  local retryAfter = math.max(1, window - (now - oldestScore))
  return {0, 0, retryAfter}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 1000)
return {1, limit - count - 1, 0}
`;

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly redis: Redis | null;
  private readonly memoryBuckets = new Map<string, Array<{ ts: number; token: string }>>();

  constructor(maxRequests: number, windowMs: number, redis: Redis | null = null) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.redis = redis;
  }

  async consume(bucketKey: string): Promise<RateLimitResult> {
    const now = Date.now();
    const token = `${now}:${crypto.randomUUID()}`;
    if (this.redis && this.redis.status === 'ready') {
      try {
        const res = (await this.redis.eval(
          SLIDING_WINDOW_LUA,
          1,
          `krikbuzz:rl:${bucketKey}`,
          String(now),
          String(this.windowMs),
          String(this.maxRequests),
          token
        )) as [number, number, number];
        return {
          allowed: Number(res[0]) === 1,
          remaining: Number(res[1]),
          retryAfterMs: Number(res[2]),
          token: Number(res[0]) === 1 ? token : undefined,
        };
      } catch {
        // Fall back to in-memory window if Redis command transiently errors
      }
    }

    const cutoff = now - this.windowMs;
    const prev = this.memoryBuckets.get(bucketKey) || [];
    const active = prev.filter((item) => item.ts > cutoff);

    if (active.length >= this.maxRequests) {
      this.memoryBuckets.set(bucketKey, active);
      const retryAfterMs = Math.max(1, this.windowMs - (now - active[0].ts));
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    active.push({ ts: now, token });
    this.memoryBuckets.set(bucketKey, active);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterMs: 0,
      token,
    };
  }

  async release(bucketKey: string, token?: string): Promise<void> {
    if (!token) return;
    if (this.redis && this.redis.status === 'ready') {
      try {
        await this.redis.zrem(`krikbuzz:rl:${bucketKey}`, token);
      } catch {
        // Ignore
      }
    }
    const prev = this.memoryBuckets.get(bucketKey);
    if (prev) {
      this.memoryBuckets.set(
        bucketKey,
        prev.filter((item) => item.token !== token)
      );
    }
  }
}
