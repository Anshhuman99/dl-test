import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getExamById, updateExam, deleteExam, handleApiError } from '@/lib/cbt-service';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const exam = await getExamById(examId, authCheck.auth.user.institutionId);
    if (!exam) {
      return NextResponse.json({ error: 'Exam not found' }, { status: 404 });
    }
    return NextResponse.json({ exam });
  } catch (err: unknown) {
    return handleApiError(err, 500);
  }
}

export async function PUT(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const body = await request.json();
    const exam = await updateExam(examId, authCheck.auth.user.institutionId, body);
    return NextResponse.json({ exam });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}

export async function DELETE(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    await deleteExam(examId, authCheck.auth.user.institutionId);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
