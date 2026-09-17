import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getAttemptResult, handleApiError } from '@/lib/cbt-service';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(request, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const result = await getAttemptResult(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id
    );
    return NextResponse.json({ result });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
