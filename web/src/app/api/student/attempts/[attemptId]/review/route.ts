import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getStudentAttemptReview, handleApiError } from '@/lib/cbt-service';

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const review = await getStudentAttemptReview(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id
    );
    return NextResponse.json({ review });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
