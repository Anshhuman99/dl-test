import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { exportDetailedSubmissionsCSV } from '@/lib/reporting-service';
import { handleApiError } from '@/lib/cbt-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;
  const { searchParams } = new URL(request.url);

  const department = searchParams.get('department') || undefined;
  const batch = searchParams.get('batch') || undefined;

  try {
    const csvContent = await exportDetailedSubmissionsCSV(
      auth.user.institutionId,
      examId,
      { department, batch }
    );

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="detailed-submissions-${examId}.csv"`,
      },
    });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
