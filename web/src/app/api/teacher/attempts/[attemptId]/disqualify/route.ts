import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { disqualifyCandidate } from '@/lib/pilot-service';
import { handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    let reason = 'Disqualified by invigilator for examination misconduct';
    try {
      const body = await request.json();
      if (body.reason && typeof body.reason === 'string') {
        reason = body.reason.trim();
      }
    } catch {
      // Body is optional; fallback to default reason
    }

    const result = await disqualifyCandidate(
      attemptId,
      authCheck.auth.user.institutionId,
      reason
    );

    return NextResponse.json(result, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
