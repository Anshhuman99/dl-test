import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getStudentExamHistory } from '@/lib/reporting-service';
import { handleApiError } from '@/lib/cbt-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['STUDENT']);
  if (errorResponse) return errorResponse;

  try {
    const history = await getStudentExamHistory(
      auth.user.institutionId,
      auth.user.id
    );

    return NextResponse.json({ history, count: history.length }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
