import { getAdaptiveExamReport } from '@/lib/adaptive-reporting';
import { getDatabasePool } from '@/lib/db';
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getExamAnalytics, handleApiError } from '@/lib/cbt-service';

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(req, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const adaptive = await getAdaptiveExamReport(getDatabasePool(), examId, authCheck.auth.user.institutionId);
    if (adaptive) return NextResponse.json({ analytics: { mode: 'ADAPTIVE', ...adaptive } });
    const analytics = await getExamAnalytics(examId, authCheck.auth.user.institutionId);
    return NextResponse.json({ analytics });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
