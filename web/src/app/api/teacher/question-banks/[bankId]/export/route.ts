import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { exportBankQuestionsToCSV } from '@/lib/question-bank-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ bankId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { bankId } = await props.params;

  try {
    const csvContent = await exportBankQuestionsToCSV(auth.user.institutionId, bankId);

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="question-bank-${bankId}.csv"`,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to export questions';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
