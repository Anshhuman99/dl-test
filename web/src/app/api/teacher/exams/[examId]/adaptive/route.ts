import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { saveAdaptiveSettings } from '@/lib/adaptive-service';
import { getExamById, handleApiError } from '@/lib/cbt-service';

export async function PUT(request: NextRequest, props: { params: Promise<{ examId: string }> }) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;
  const { examId } = await props.params;
  const { institutionId } = authCheck.auth.user;
  try {
    await saveAdaptiveSettings(examId, institutionId, await request.json());
    return NextResponse.json({ exam: await getExamById(examId, institutionId) });
  } catch (error) {
    return handleApiError(error, 400);
  }
}
