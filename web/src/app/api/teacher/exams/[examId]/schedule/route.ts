import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { updateExamSchedule } from '@/lib/scheduling-service';
import { handleApiError } from '@/lib/cbt-service';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;

  try {
    const body = await request.json();
    const result = await updateExamSchedule(
      auth.user.institutionId,
      auth.user.id,
      examId,
      {
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        maxAttempts: body.maxAttempts,
        targetDepartment: body.targetDepartment,
        targetBatch: body.targetBatch,
      }
    );

    return NextResponse.json({ success: true, exam: result }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
