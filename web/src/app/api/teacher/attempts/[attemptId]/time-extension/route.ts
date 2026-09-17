import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { grantTimeExtension } from '@/lib/pilot-service';
import { handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const body = await request.json();
    const extraMinutes = Number(body.extraMinutes);

    if (!extraMinutes || isNaN(extraMinutes)) {
      return NextResponse.json(
        { error: 'Valid extraMinutes number is required.' },
        { status: 400 }
      );
    }

    const result = await grantTimeExtension(
      attemptId,
      authCheck.auth.user.institutionId,
      extraMinutes
    );

    return NextResponse.json(result, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
