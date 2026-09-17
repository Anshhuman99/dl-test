import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { updateQuestion, removeQuestion, handleApiError } from '@/lib/cbt-service';

export async function PUT(
  request: NextRequest,
  props: { params: Promise<{ examId: string; questionId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId, questionId } = await props.params;

  try {
    const body = await request.json();
    const exam = await updateQuestion(examId, questionId, authCheck.auth.user.institutionId, body);
    return NextResponse.json({ exam });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}

export async function DELETE(
  request: NextRequest,
  props: { params: Promise<{ examId: string; questionId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId, questionId } = await props.params;

  try {
    const exam = await removeQuestion(examId, questionId, authCheck.auth.user.institutionId);
    return NextResponse.json({ exam });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
