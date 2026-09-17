import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { dispatchExamScheduleNotifications } from '@/lib/notification-service';
import { handleApiError } from '@/lib/cbt-service';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;

  try {
    const result = await dispatchExamScheduleNotifications(
      auth.user.institutionId,
      examId
    );

    return NextResponse.json({ success: true, dispatched: result.dispatchedCount }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
