import Redis from 'ioredis';

export function redisUrl() {
  return process.env.REDIS_URL?.trim() || undefined;
}

export function redisKey(key) {
  return `${process.env.REDIS_KEY_PREFIX?.trim() || 'di-test'}:${key}`;
}

export function createRedisConnection(url, options = {}) {
  const client = new Redis(url, {
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 0,
    connectTimeout: 1500,
    commandTimeout: 750,
    retryStrategy: attempt => Math.min(attempt * 200, 2000),
    ...options,
  });
  // Callers handle command failures. Avoid logging connection URLs or credentials.
  client.on('error', () => {});
  return client;
}

export function getRedis() {
  const url = redisUrl();
  if (!url) return undefined;
  if (!globalThis.__diTestRedis) globalThis.__diTestRedis = createRedisConnection(url);
  return globalThis.__diTestRedis;
}
