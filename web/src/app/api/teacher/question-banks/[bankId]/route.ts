import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getQuestionBank, deleteQuestionBank } from '@/lib/question-bank-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ bankId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { bankId } = await props.params;
  const bank = await getQuestionBank(auth.user.institutionId, bankId);

  if (!bank) {
    return NextResponse.json({ error: 'Question bank not found' }, { status: 404 });
  }

  return NextResponse.json({ questionBank: bank }, { status: 200 });
}

export async function DELETE(
  request: NextRequest,
  props: { params: Promise<{ bankId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { bankId } = await props.params;
  const deleted = await deleteQuestionBank(auth.user.institutionId, bankId);

  if (!deleted) {
    return NextResponse.json({ error: 'Question bank not found' }, { status: 404 });
  }

  return NextResponse.json({ success: true, message: 'Question bank deleted' });
}
