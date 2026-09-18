import { NextResponse } from 'next/server';
import { checkDatabaseHealth, getDatabasePool, getPoolMetrics } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const dbHealth = await checkDatabaseHealth();
  let poolMetrics = { totalCount: 0, idleCount: 0, waitingCount: 0, max: 10 };
  try {
    const pool = getDatabasePool();
    poolMetrics = getPoolMetrics(pool);
  } catch {
    // Ignore pool lookup failure during mock
  }

  const isDbHealthy = dbHealth.healthy && (dbHealth.latencyMs === undefined || dbHealth.latencyMs < 1000);
  const isPoolHealthy = poolMetrics.waitingCount === 0;

  if (isDbHealthy && isPoolHealthy) {
    return NextResponse.json(
      {
        status: 'ready',
        database: 'connected',
        latencyMs: dbHealth.latencyMs,
        pool: poolMetrics,
      },
      { status: 200 }
    );
  }

  return NextResponse.json(
    {
      status: 'not_ready',
      database: dbHealth.healthy ? 'high_latency' : 'disconnected',
      error: dbHealth.error,
      pool: poolMetrics,
    },
    { status: 503 }
  );
}
