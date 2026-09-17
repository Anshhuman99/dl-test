import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { startOrResumeAttempt, handleApiError } from '@/lib/cbt-service';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(request, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const forwardedFor = request.headers.get('x-forwarded-for');
    const realIp = request.headers.get('x-real-ip');
    const clientIp = (forwardedFor ? forwardedFor.split(',')[0].trim() : null) || realIp || '127.0.0.1';

    const attempt = await startOrResumeAttempt(
      examId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      clientIp
    );
    return NextResponse.json({ attempt }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
