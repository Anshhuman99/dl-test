import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { verifyAttemptFace } from '@/lib/face-service';
import { handleApiError } from '@/lib/cbt-service';

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const body = await req.json();
    const snapshotData = body.snapshotData || body.snapshot_data;
    const verificationType = body.verificationType || body.verification_type || 'PRE_EXAM';

    const verification = await verifyAttemptFace(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      snapshotData,
      verificationType
    );

    return NextResponse.json({ verification });
  } catch (err) {
    return handleApiError(err, 400);
  }
}
