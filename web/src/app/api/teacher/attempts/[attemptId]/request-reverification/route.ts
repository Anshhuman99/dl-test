import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { requestAttemptReverification } from '@/lib/face-service';
import { handleApiError } from '@/lib/cbt-service';

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const body = await req.json().catch(() => ({}));
    const reason = body.reason || 'Invigilator requested verification check';

    const result = await requestAttemptReverification(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      reason
    );

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, 400);
  }
}
