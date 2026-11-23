import { getRedis, redisKey, redisUrl } from '../../redis.mjs';

export function redisProctoringEnabled() {
  return Boolean(redisUrl());
}

/** Publish only after PostgreSQL returns the committed write. HTTP history covers missed notifications. */
export async function publishProctoringEvents(rows: { notification: string }[]) {
  if (!rows.length) return;
  const redis = getRedis();
  if (!redis) return;
  await Promise.all(rows.map(({ notification }) =>
    redis.publish(redisKey('proctoring'), notification).catch(() => {
      // Proctoring delivery is best effort. The event is already durable.
    })
  ));
}
