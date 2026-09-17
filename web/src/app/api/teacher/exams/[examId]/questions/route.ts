import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { addQuestion, handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const body = await request.json();
    const exam = await addQuestion(examId, authCheck.auth.user.institutionId, body);
    return NextResponse.json({ exam }, { status: 201 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
