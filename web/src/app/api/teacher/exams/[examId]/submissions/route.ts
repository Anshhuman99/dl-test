import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { listExamSubmissions, handleApiError } from '@/lib/cbt-service';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const data = await listExamSubmissions(examId, authCheck.auth.user.institutionId);
    return NextResponse.json(data);
  } catch (err: unknown) {
    return handleApiError(err, 500);
  }
}
