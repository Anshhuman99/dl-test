import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { exportExamResultsCsv, handleApiError } from '@/lib/cbt-service';

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const authCheck = await requireRole(req, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { examId } = await props.params;

  try {
    const csvContent = await exportExamResultsCsv(examId, authCheck.auth.user.institutionId);

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="exam-results-${examId}.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err, 500);
  }
}
