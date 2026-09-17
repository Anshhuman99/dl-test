import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getInvigilatorRoster, markCandidateAttendance } from '@/lib/scheduling-service';
import { handleApiError } from '@/lib/cbt-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;

  try {
    const roster = await getInvigilatorRoster(auth.user.institutionId, examId);
    return NextResponse.json({ roster, count: roster.length }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;

  try {
    const body = await request.json();
    const { studentId, status } = body;

    if (!studentId || !status || !['PRESENT', 'ABSENT', 'ALLOCATED'].includes(status)) {
      return NextResponse.json(
        { error: 'Valid studentId and status (PRESENT, ABSENT, ALLOCATED) are required' },
        { status: 400 }
      );
    }

    const result = await markCandidateAttendance(
      auth.user.institutionId,
      examId,
      studentId,
      status
    );

    return NextResponse.json({ success: true, result }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
