/**
 * DI Test — Sliding-window rate limiter
 * Protects authentication, exam operations, and public endpoints from abuse and brute-force attacks.
 */

import { randomUUID } from 'node:crypto';
import { getRedis, redisKey } from '../../redis.mjs';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
}

interface WindowEntry {
  timestamps: number[];
}

export class RateLimiter {
  private cache = new Map<string, WindowEntry>();
  private sweepInterval: NodeJS.Timeout | null = null;

  constructor(private cleanupIntervalMs: number = 60000) {
    // Periodically prune stale keys to prevent memory leaks
    if (typeof setInterval !== 'undefined') {
      this.sweepInterval = setInterval(() => this.cleanup(), this.cleanupIntervalMs);
      if (this.sweepInterval && this.sweepInterval.unref) {
        this.sweepInterval.unref();
      }
    }
  }

  /**
   * Checks if a request key has exceeded the allowed requests within the time window.
   */
  public check(key: string, limit: number, windowMs: number): RateLimitResult {
    const now = Date.now();
    const windowStart = now - windowMs;

    let entry = this.cache.get(key);
    if (!entry) {
      entry = { timestamps: [] };
      this.cache.set(key, entry);
    }

    // Filter out timestamps outside the sliding window
    entry.timestamps = entry.timestamps.filter((ts) => ts > windowStart);

    if (entry.timestamps.length >= limit) {
      const oldestInWindow = entry.timestamps[0];
      const resetMs = Math.max(0, oldestInWindow + windowMs - now);
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetMs,
      };
    }

    entry.timestamps.push(now);
    const resetMs = windowMs;

    return {
      allowed: true,
      limit,
      remaining: limit - entry.timestamps.length,
      resetMs,
    };
  }

  /**
   * Clears all recorded timestamps for a key (e.g. upon successful authentication).
   */
  public reset(key: string): void {
    this.cache.delete(key);
  }

  /**
   * Cleans up all stale entries in the cache.
   */
  public cleanup(): void {
    const now = Date.now();
    const maxWindowMs = 300000; // 5 minutes
    for (const [key, entry] of this.cache.entries()) {
      entry.timestamps = entry.timestamps.filter((ts) => ts > now - maxWindowMs);
      if (entry.timestamps.length === 0) {
        this.cache.delete(key);
      }
    }
  }

  public destroy(): void {
    if (this.sweepInterval) {
      clearInterval(this.sweepInterval);
      this.sweepInterval = null;
    }
    this.cache.clear();
  }
}

// Global rate limiter singleton
declare global {
  var __diTestRateLimiter: RateLimiter | undefined;
}

export function getRateLimiter(): RateLimiter {
  if (!globalThis.__diTestRateLimiter) {
    globalThis.__diTestRateLimiter = new RateLimiter();
  }
  return globalThis.__diTestRateLimiter;
}

const slidingWindow = `
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
local count = redis.call('ZCARD', KEYS[1])
if count >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, 0, oldest[2] + window - now}
end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return {1, limit - count - 1, window}
`;

export async function checkRateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const redis = getRedis();
  if (!redis) return getRateLimiter().check(key, limit, windowMs);
  try {
    const [allowed, remaining, resetMs] = await redis.eval(
      slidingWindow, 1, redisKey(`limit:${key}`), limit, windowMs, randomUUID(),
    ) as [number, number, number];
    return { allowed: allowed === 1, limit, remaining, resetMs };
  } catch {
    throw new RateLimitUnavailable();
  }
}

export async function resetRateLimit(key: string) {
  const redis = getRedis();
  if (!redis) return getRateLimiter().reset(key);
  await redis.del(redisKey(`limit:${key}`)).catch(() => {});
}

export class RateLimitUnavailable extends Error {
  constructor() {
    super('This request is temporarily unavailable. Please try again.');
  }

  response() {
    return Response.json({ error: this.message }, { status: 503, headers: { 'Retry-After': '2' } });
  }
}
