import type { Redis } from 'ioredis';

interface MemoryBucket {
  timestamps: number[];
}

export class RateLimiter {
  private memory = new Map<string, MemoryBucket>();
  private getRedis: () => Redis | null;

  constructor(getRedis: () => Redis | null) {
    this.getRedis = getRedis;
  }

  public async consume(
    key: string,
    maxRequests: number,
    windowMs: number
  ): Promise<{ allowed: boolean; remaining: number; retryAfterSec: number }> {
    const redis = this.getRedis();
    if (redis) {
      try {
        const redisKey = `krikbuzz:rl:${key}`;
        const count = await redis.incr(redisKey);
        if (count === 1) {
          await redis.pexpire(redisKey, windowMs);
        }
        const ttl = await redis.pttl(redisKey);
        const retryAfterSec = Math.max(1, Math.ceil((ttl > 0 ? ttl : windowMs) / 1000));
        return {
          allowed: count <= maxRequests,
          remaining: Math.max(0, maxRequests - count),
          retryAfterSec,
        };
      } catch {
        // Fallback to in-memory limiter if Redis blips
      }
    }

    const now = Date.now();
    const bucket = this.memory.get(key) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < windowMs);

    if (bucket.timestamps.length >= maxRequests) {
      this.memory.set(key, bucket);
      const oldest = bucket.timestamps[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    bucket.timestamps.push(now);
    this.memory.set(key, bucket);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - bucket.timestamps.length),
      retryAfterSec: 0,
    };
  }
}
