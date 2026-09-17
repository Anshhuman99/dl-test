import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { listStudentResults, handleApiError } from '@/lib/cbt-service';

export async function GET(req: NextRequest) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    const results = await listStudentResults(
      authCheck.auth.user.id,
      authCheck.auth.user.institutionId
    );
    return NextResponse.json({ results });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
