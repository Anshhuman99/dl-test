import { getAdaptiveExamReport } from '@/lib/adaptive-reporting';
import { getDatabasePool } from '@/lib/db';
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getInstitutionalBatchReport } from '@/lib/reporting-service';
import { handleApiError } from '@/lib/cbt-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;

  try {
    const adaptive = await getAdaptiveExamReport(getDatabasePool(), examId, auth.user.institutionId);
    if (adaptive) return NextResponse.json({ report: { mode: 'ADAPTIVE', ...adaptive } });
    const report = await getInstitutionalBatchReport(
      auth.user.institutionId,
      examId
    );

    return NextResponse.json({ report }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
