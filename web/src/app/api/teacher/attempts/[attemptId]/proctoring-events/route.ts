import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getAttemptProctoringEvents } from '@/lib/proctoring-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  // 1. Enforce teacher or admin authentication
  const authCheck = await requireRole(req, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const url = new URL(req.url);
    const eventType = url.searchParams.get('eventType') || undefined;
    const limitParam = url.searchParams.get('limit');
    const offsetParam = url.searchParams.get('offset');

    const limit = limitParam ? parseInt(limitParam, 10) : undefined;
    const offset = offsetParam ? parseInt(offsetParam, 10) : undefined;

    const events = await getAttemptProctoringEvents(
      attemptId,
      authCheck.auth.user.institutionId,
      {
        eventType,
        limit,
        offset,
      }
    );

    return NextResponse.json({ events }, { status: 200 });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
