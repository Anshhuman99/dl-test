import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { createQuestionBank, listQuestionBanks } from '@/lib/question-bank-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const subject = searchParams.get('subject') || undefined;
  const searchQuery = searchParams.get('searchQuery') || undefined;

  const banks = await listQuestionBanks(auth.user.institutionId, { subject, searchQuery });
  return NextResponse.json({ questionBanks: banks, count: banks.length }, { status: 200 });
}

export async function POST(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  try {
    const body = await request.json();
    const { title, description, subject } = body;

    if (!title || typeof title !== 'string' || title.trim().length === 0) {
      return NextResponse.json({ error: 'Title is required' }, { status: 400 });
    }
    if (!subject || typeof subject !== 'string' || subject.trim().length === 0) {
      return NextResponse.json({ error: 'Subject is required' }, { status: 400 });
    }

    const bank = await createQuestionBank(
      auth.user.institutionId,
      auth.user.id,
      { title, description, subject }
    );

    return NextResponse.json({ success: true, questionBank: bank }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to create question bank';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
