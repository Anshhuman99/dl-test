import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { enrollStudentFace } from '@/lib/face-service';
import { handleApiError } from '@/lib/cbt-service';
import { enforceSecureRequest } from '@/lib/biometric-privacy';

export async function POST(req: NextRequest) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    enforceSecureRequest(req);
    const body = await req.json();
    const photoData = body.photoData || body.photo_data;

    const profile = await enrollStudentFace(
      authCheck.auth.user.id,
      authCheck.auth.user.institutionId,
      photoData
    );

    return NextResponse.json({ profile }, { status: 201 });
  } catch (err) {
    return handleApiError(err, 400);
  }
}
