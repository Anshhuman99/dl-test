import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { reorderQuestions, handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const body = await request.json();
    if (!body || !Array.isArray(body.questionIds)) {
      return NextResponse.json({ error: 'questionIds array is required' }, { status: 400 });
    }

    const exam = await reorderQuestions(examId, authCheck.auth.user.institutionId, body.questionIds);
    return NextResponse.json({ exam });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
