import { NextRequest, NextResponse } from 'next/server';
import { getRedis } from '../../../../redis.mjs';
import { version } from '../../../../package.json';
import { checkDatabaseHealth, getDatabasePool, getPoolMetrics } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req?: NextRequest) {
  const searchParams = req?.url ? new URL(req.url).searchParams : new URLSearchParams();
  const probe = searchParams.get('probe');
  const timestamp = new Date().toISOString();
  const mem = process.memoryUsage();
  const systemMetrics = {
    heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
    heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
    rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
    uptimeSec: Math.round(process.uptime()),
  };

  // 1. Liveness probe (checks process responsiveness and memory headroom)
  if (probe === 'liveness') {
    const isMemoryExceeded = mem.heapUsed > 1.5 * 1024 * 1024 * 1024;
    if (isMemoryExceeded) {
      return NextResponse.json(
        { status: 'error', reason: 'Memory limit exceeded', system: systemMetrics },
        { status: 503 }
      );
    }
    return NextResponse.json({ status: 'ok', probe: 'liveness', timestamp }, { status: 200 });
  }

  // 2. Full diagnostics & Readiness check
  const dbHealth = await checkDatabaseHealth();
  let poolMetrics = { totalCount: 0, idleCount: 0, waitingCount: 0, max: 10 };
  try {
    const pool = getDatabasePool();
    poolMetrics = getPoolMetrics(pool);
  } catch {
    // Ignore pool lookup failure during mock
  }

  const poolSaturationPct = poolMetrics.max > 0 
    ? Math.round((poolMetrics.totalCount / poolMetrics.max) * 100) 
    : 0;

  const isDbHealthy = dbHealth.healthy && (dbHealth.latencyMs === undefined || dbHealth.latencyMs < 1000);
  const isPoolHealthy = poolMetrics.waitingCount === 0 || poolMetrics.waitingCount < 5;
  const isOverallHealthy = isDbHealthy && isPoolHealthy;

  const redis = getRedis();
  const responsePayload = {
    status: isOverallHealthy ? 'ok' : 'error',
    timestamp,
    application: 'DI Test',
    phase: 'scale-and-availability',
    version,
    redis: redis ? (redis.status === 'ready' ? 'connected' : 'unavailable') : 'disabled',
    database: {
      status: dbHealth.healthy ? 'connected' : 'disconnected',
      query: dbHealth.query,
      result: dbHealth.result,
      latencyMs: dbHealth.latencyMs,
      error: dbHealth.error,
    },
    pool: {
      ...poolMetrics,
      saturationPct: poolSaturationPct,
    },
    system: systemMetrics,
  };

  if (isOverallHealthy) {
    return NextResponse.json(responsePayload, { status: 200 });
  }

  return NextResponse.json(responsePayload, { status: 503 });
}
