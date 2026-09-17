import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { listTeacherExams, createExam, handleApiError } from '@/lib/cbt-service';

export async function GET(request: NextRequest) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    const exams = await listTeacherExams(authCheck.auth.user.institutionId);
    return NextResponse.json({ exams });
  } catch (err: unknown) {
    return handleApiError(err, 500);
  }
}

export async function POST(request: NextRequest) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    const body = await request.json();
    const exam = await createExam(
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      body
    );
    return NextResponse.json({ exam }, { status: 201 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
