import { NextResponse } from 'next/server';
import { checkDatabaseHealth, getDatabasePool } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const dbHealth = await checkDatabaseHealth();
  const timestamp = new Date().toISOString();

  let poolMetrics = { totalCount: 0, idleCount: 0, waitingCount: 0 };
  try {
    const pool = getDatabasePool();
    poolMetrics = {
      totalCount: pool.totalCount,
      idleCount: pool.idleCount,
      waitingCount: pool.waitingCount,
    };
  } catch {
    // Ignore pool lookup failure during mock
  }

  const mem = process.memoryUsage();
  const systemMetrics = {
    heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
    heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
    rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
    uptimeSec: Math.round(process.uptime()),
  };

  if (dbHealth.healthy) {
    return NextResponse.json(
      {
        status: 'ok',
        timestamp,
        application: 'DI Test',
        phase: '01-foundation',
        version: '0.3.0',
        database: {
          status: 'connected',
          query: dbHealth.query,
          result: dbHealth.result,
          latencyMs: dbHealth.latencyMs,
        },
        pool: poolMetrics,
        system: systemMetrics,
      },
      { status: 200 }
    );
  }

  return NextResponse.json(
    {
      status: 'error',
      timestamp,
      application: 'DI Test',
      phase: '01-foundation',
      version: '0.3.0',
      database: {
        status: 'disconnected',
        query: dbHealth.query,
        error: dbHealth.error,
      },
      pool: poolMetrics,
      system: systemMetrics,
    },
    { status: 503 }
  );
}
