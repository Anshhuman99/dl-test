import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getStudentFaceProfile } from '@/lib/face-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(req: NextRequest) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    const profile = await getStudentFaceProfile(
      authCheck.auth.user.id,
      authCheck.auth.user.institutionId
    );

    return NextResponse.json({ profile, enrolled: profile !== null });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
