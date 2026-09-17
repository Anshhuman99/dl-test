import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { checkCandidateEligibility } from '@/lib/scheduling-service';
import { handleApiError } from '@/lib/cbt-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['STUDENT']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;

  try {
    const result = await checkCandidateEligibility(
      examId,
      auth.user.id,
      auth.user.institutionId
    );

    return NextResponse.json({ eligibility: result }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
