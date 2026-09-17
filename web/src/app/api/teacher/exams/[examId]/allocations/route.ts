import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { listExamAllocations, allocateCandidate } from '@/lib/pilot-service';
import { allocateWorkstationsBatch } from '@/lib/scheduling-service';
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
    const allocations = await listExamAllocations(
      examId,
      auth.user.institutionId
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
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;

  try {
    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      // Body is optional for batch
    }

    // Single candidate allocation (v0.2 contract)
    if (body.studentId && typeof body.studentId === 'string') {
      const allocation = await allocateCandidate(
        examId,
        auth.user.institutionId,
        body.studentId,
        (body.workstationId as string) || null
      );
      return NextResponse.json({ allocation }, { status: 201 });
    }

    // Batch candidate allocation (v0.3 contract)
    const result = await allocateWorkstationsBatch({
      institutionId: auth.user.institutionId,
      examId,
      labName: body.labName as string | undefined,
      studentIds: body.studentIds as string[] | undefined,
    });

    return NextResponse.json(
      { success: true, count: result.allocatedCount, allocations: result.allocations },
      { status: 200 }
    );
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
