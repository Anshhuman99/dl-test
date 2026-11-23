import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { listAttemptFaceVerifications } from '@/lib/face-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const verifications = await listAttemptFaceVerifications(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id
    );

    return NextResponse.json({ verifications }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
