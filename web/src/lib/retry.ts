/**
 * DI Test — Resilient Retry Utility (v0.5.2)
 * Provides exponential backoff with full jitter for transient database and network failures.
 */

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryOn?: (error: unknown) => boolean;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
}

const RETRYABLE_SQL_CODES = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
]);

const RETRYABLE_ERROR_STRINGS = [
  'econnrefused',
  'etimedout',
  'connect_timeout',
  'connection terminated unexpectedly',
  'timeout exceeded when trying to connect',
  'client has been closed',
  'deadlock detected',
  'could not serialize access',
];

export function isRetryableError(error: unknown): boolean {
  if (!error) return false;

  const err = error as Record<string, unknown>;
  const code = typeof err.code === 'string' ? err.code : '';
  if (code && RETRYABLE_SQL_CODES.has(code)) {
    return true;
  }

  const message = (typeof err.message === 'string' ? err.message : String(error)).toLowerCase();
  for (const phrase of RETRYABLE_ERROR_STRINGS) {
    if (message.includes(phrase)) {
      return true;
    }
  }

  return false;
}

/**
 * Executes an asynchronous function with exponential backoff and jitter for transient errors.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options?: RetryOptions
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 50;
  const maxDelayMs = options?.maxDelayMs ?? 1000;
  const retryOn = options?.retryOn ?? isRetryableError;

  let attempt = 0;

  while (true) {
    try {
      return await fn();
    } catch (err: unknown) {
      attempt++;
      if (attempt > maxRetries || !retryOn(err)) {
        throw err;
      }

      // Calculate exponential backoff with full jitter
      const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));
      const jitteredDelay = Math.floor(Math.random() * expDelay);

      if (options?.onRetry) {
        options.onRetry(err, attempt, jitteredDelay);
      }

      await new Promise((resolve) => setTimeout(resolve, jitteredDelay));
    }
  }
}
