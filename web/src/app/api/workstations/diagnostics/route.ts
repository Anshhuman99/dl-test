import { NextRequest, NextResponse } from 'next/server';
import { getDatabasePool } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const pool = getDatabasePool();
    const body = await req.json().catch(() => ({}));
    const {
      stationCode,
      clientTimestamp,
      screenWidth,
      screenHeight,
      hasCamera,
      supportsFullscreen,
      supportsLocalStorage,
    } = body;

    const serverNow = Date.now();
    const clientNow = clientTimestamp ? new Date(clientTimestamp).getTime() : serverNow;
    const clockSkewMs = Math.abs(serverNow - clientNow);

    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
                     req.headers.get('x-real-ip') ||
                     '127.0.0.1';

    const checks = [
      {
        name: 'clock_sync',
        passed: clockSkewMs < 30000,
        value: `${clockSkewMs}ms skew`,
        threshold: '< 30000ms',
      },
      {
        name: 'resolution',
        passed: !screenWidth || (screenWidth >= 1024 && screenHeight >= 720),
        value: screenWidth ? `${screenWidth}x${screenHeight}` : 'Unknown',
        threshold: '>= 1024x720',
      },
      {
        name: 'fullscreen_support',
        passed: supportsFullscreen !== false,
        value: supportsFullscreen !== false ? 'Supported' : 'Not supported',
      },
      {
        name: 'storage_support',
        passed: supportsLocalStorage !== false,
        value: supportsLocalStorage !== false ? 'Supported' : 'Not supported',
      },
      {
        name: 'camera_hardware',
        passed: hasCamera !== false,
        value: hasCamera !== false ? 'Available' : 'Missing',
      },
    ];

    const allPassed = checks.every((c) => c.passed);
    const hasWarnings = checks.some((c) => !c.passed && c.name === 'camera_hardware');
    const overallStatus = allPassed ? 'PASS' : hasWarnings ? 'WARNING' : 'FAIL';

    // If workstation code is provided and station exists, update workstation record
    if (stationCode) {
      await pool.query(
        `UPDATE lab_workstations 
         SET last_diagnostic_at = NOW(), 
             diagnostic_results = $1,
             ip_address = $2
         WHERE station_code = $3`,
        [JSON.stringify({ status: overallStatus, checks, testedAt: new Date().toISOString() }), clientIp, stationCode]
      );
    }

    return NextResponse.json({
      status: overallStatus,
      clientIp,
      serverTime: new Date(serverNow).toISOString(),
      clockSkewMs,
      checks,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Diagnostic evaluation failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
