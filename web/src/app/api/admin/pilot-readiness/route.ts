import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getPilotReadinessReport } from '@/lib/pilot-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(request: NextRequest) {
  const authCheck = await requireRole(request, ['ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    const report = await getPilotReadinessReport();
    return NextResponse.json(report, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err, 500);
  }
}
