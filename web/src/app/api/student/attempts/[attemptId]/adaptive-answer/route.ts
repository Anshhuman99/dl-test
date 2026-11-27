import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { commitAdaptiveAnswer } from '@/lib/adaptive-service';
import { getAttemptState, handleApiError } from '@/lib/cbt-service';

export async function POST(request: NextRequest, props: { params: Promise<{ attemptId: string }> }) {
  const authCheck = await requireRole(request, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;
  const { attemptId } = await props.params;
  const { id, institutionId } = authCheck.auth.user;
  try {
    await commitAdaptiveAnswer(attemptId, institutionId, id, await request.json());
    return NextResponse.json({ attempt: await getAttemptState(attemptId, institutionId, id) });
  } catch (error) {
    return handleApiError(error, 400);
  }
}
