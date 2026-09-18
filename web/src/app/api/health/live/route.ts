import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const mem = process.memoryUsage();
  // Ensure heap is within acceptable limits (1.5GB)
  if (mem.heapUsed > 1.5 * 1024 * 1024 * 1024) {
    return NextResponse.json(
      { status: 'unhealthy', reason: 'Heap memory limit exceeded' },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      status: 'alive',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
    { status: 200 }
  );
}
