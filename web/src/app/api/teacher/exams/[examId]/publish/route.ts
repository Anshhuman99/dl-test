import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { publishExam, handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const exam = await publishExam(examId, authCheck.auth.user.institutionId);
    return NextResponse.json({ exam });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
