import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { saveStudentAnswer, handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(request, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const body = await request.json();
    const answer = await saveStudentAnswer(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      body
    );
    return NextResponse.json({ answer });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
