import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getStudentExamOverview, handleApiError } from '@/lib/cbt-service';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const exam = await getStudentExamOverview(examId, authCheck.auth.user.institutionId);
    if (!exam) {
      return NextResponse.json({ error: 'Exam not found' }, { status: 404 });
    }
    return NextResponse.json({ exam });
  } catch (err: unknown) {
    return handleApiError(err, 500);
  }
}
