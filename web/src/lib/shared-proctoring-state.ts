import { randomUUID } from 'node:crypto';
import { getRedis, redisKey } from '../../redis.mjs';
import { openBiometric, sealBiometric } from './biometric-privacy';
import { ServiceError } from './cbt-service';

const acquire = `
if not redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2], 'NX') then return nil end
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
return {now, redis.call('GET', KEYS[2])}
`;

const finish = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2] ~= '' then redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[3]) end
redis.call('DEL', KEYS[1])
return 1
`;

export async function claimProctoringState<T>(
  scope: string, id: string, institutionId: string, subjectId: string, ttlMs: number,
) {
  const redis = getRedis();
  if (!redis) return undefined;

  const key = redisKey(`proctoring:{${scope}:${id}}`);
  const token = randomUUID();
  const lock = key + ':lock';
  const purpose = `${scope}:${id}`;
  const unavailable = () => new ServiceError('Proctoring coordination is temporarily unavailable.', 503);

  const claim = await redis.eval(acquire, 2, lock, key, token, 30_000)
    .catch(() => { throw unavailable(); }) as [number, string | null] | null;
  if (!claim) throw new ServiceError('A proctoring request is already in progress. Try again shortly.', 429);

  const complete = async (value?: T) => {
    const payload = value === undefined ? '' : sealBiometric(
      Buffer.from(JSON.stringify(value)), institutionId, subjectId, purpose,
    ).toString('base64');
    const owned = await redis.eval(finish, 2, lock, key, token, payload, ttlMs)
      .catch(() => { throw unavailable(); });
    if (!owned) throw unavailable();
  };

  try {
    const [now, payload] = claim;
    const value = payload
      ? JSON.parse(openBiometric(Buffer.from(payload, 'base64'), institutionId, subjectId, purpose).toString()) as T
      : undefined;
    return { now, value, complete };
  } catch (error) {
    await complete().catch(() => {});
    throw error;
  }
}
