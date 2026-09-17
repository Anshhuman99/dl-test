import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { invigilatorForceSubmit } from '@/lib/pilot-service';
import { handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const result = await invigilatorForceSubmit(
      attemptId,
      authCheck.auth.user.institutionId
    );

    return NextResponse.json({ success: true, result }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
