import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { reviewFaceVerification } from '@/lib/face-service';
import { handleApiError } from '@/lib/cbt-service';

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string; verificationId: string }> }
) {
  const authCheck = await requireRole(req, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId, verificationId } = await props.params;

  try {
    const body = await req.json();
    const decision = body.decision;
    const notes = body.notes || '';

    if (!decision || !['APPROVED', 'REJECTED', 'DISMISSED'].includes(decision)) {
      return NextResponse.json(
        { error: 'Invalid review decision. Must be APPROVED, REJECTED, or DISMISSED.' },
        { status: 400 }
      );
    }

    const result = await reviewFaceVerification(
      attemptId,
      verificationId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      decision,
      notes
    );

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, 400);
  }
}
