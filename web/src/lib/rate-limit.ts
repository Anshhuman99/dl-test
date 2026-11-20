/**
 * DI Test — Sliding-Window In-Memory Rate Limiter (v0.5.2)
 * Protects authentication, exam operations, and public endpoints from abuse and brute-force attacks.
 */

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
