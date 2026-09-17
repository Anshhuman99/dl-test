import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { submitExamAttempt, handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(request, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const result = await submitExamAttempt(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id
    );
    return NextResponse.json({ result });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
