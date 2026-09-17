import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getExamSecurityOverview } from '@/lib/security-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(req, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const overview = await getExamSecurityOverview(
      examId,
      authCheck.auth.user.institutionId
    );
    return NextResponse.json({ overview });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
