import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getLiveProctorData } from '@/lib/pilot-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const data = await getLiveProctorData(
      examId,
      authCheck.auth.user.institutionId
    );
    return NextResponse.json(data, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
