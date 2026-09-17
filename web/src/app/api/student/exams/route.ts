import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { listStudentAvailableExams, handleApiError } from '@/lib/cbt-service';

export async function GET(request: NextRequest) {
  const authCheck = await requireRole(request, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    const exams = await listStudentAvailableExams(
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id
    );
    return NextResponse.json({ exams });
  } catch (err: unknown) {
    return handleApiError(err, 500);
  }
}
