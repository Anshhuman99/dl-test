import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getAttemptSecuritySummary } from '@/lib/security-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const summary = await getAttemptSecuritySummary(
      attemptId,
      authCheck.auth.user.institutionId
    );
    return NextResponse.json({ summary });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
