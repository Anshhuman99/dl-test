import { NextResponse } from 'next/server';
import { checkDatabaseHealth } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const dbHealth = await checkDatabaseHealth();
  const timestamp = new Date().toISOString();

  if (dbHealth.healthy) {
    return NextResponse.json(
      {
        status: 'ok',
        timestamp,
        application: 'DI Test',
        phase: '01-foundation',
        database: {
          status: 'connected',
          query: dbHealth.query,
          result: dbHealth.result,
          latencyMs: dbHealth.latencyMs,
        },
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
      database: {
        status: 'disconnected',
        query: dbHealth.query,
        error: dbHealth.error,
      },
    },
    { status: 503 }
  );
}
