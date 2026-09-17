import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { listExamAllocations, allocateCandidate } from '@/lib/pilot-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const allocations = await listExamAllocations(
      examId,
      authCheck.auth.user.institutionId
    );
    return NextResponse.json({ allocations }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const body = await request.json();
    const { studentId, workstationId } = body;

    if (!studentId || typeof studentId !== 'string') {
      return NextResponse.json(
        { error: 'Valid studentId is required.' },
        { status: 400 }
      );
    }

    const allocation = await allocateCandidate(
      examId,
      authCheck.auth.user.institutionId,
      studentId,
      workstationId || null
    );

    return NextResponse.json({ allocation }, { status: 201 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
