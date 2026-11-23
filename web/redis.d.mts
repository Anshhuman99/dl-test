import type Redis from 'ioredis';
import type { RedisOptions } from 'ioredis';

export function redisUrl(): string | undefined;
export function redisKey(key: string): string;
export function createRedisConnection(url: string, options?: RedisOptions): Redis;
export function getRedis(): Redis | undefined;
