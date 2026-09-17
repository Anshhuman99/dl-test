import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import {
  addBankQuestion,
  searchBankQuestions,
  parseQuestionsCSV,
  BankQuestionInput,
} from '@/lib/question-bank-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ bankId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { bankId } = await props.params;
  const { searchParams } = new URL(request.url);

  const topic = searchParams.get('topic') || undefined;
  const difficulty = (searchParams.get('difficulty') as 'EASY' | 'MEDIUM' | 'HARD') || undefined;
  const searchQuery = searchParams.get('searchQuery') || undefined;
  const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : 50;
  const offset = searchParams.get('offset') ? parseInt(searchParams.get('offset')!, 10) : 0;

  const { questions, total } = await searchBankQuestions(auth.user.institutionId, {
    bankId,
    topic,
    difficulty,
    searchQuery,
    limit,
    offset,
  });

  return NextResponse.json({ questions, total }, { status: 200 });
}

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ bankId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { bankId } = await props.params;

  try {
    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('text/csv')) {
      const csvText = await request.text();
      const parsed = parseQuestionsCSV(csvText);
      if (parsed.length === 0) {
        return NextResponse.json({ error: 'No valid questions found in CSV' }, { status: 400 });
      }

      const createdQuestions = [];
      for (const q of parsed) {
        const created = await addBankQuestion(auth.user.institutionId, bankId, q);
        createdQuestions.push(created);
      }

      return NextResponse.json(
        { success: true, count: createdQuestions.length, questions: createdQuestions },
        { status: 201 }
      );
    }

    const body = await request.json();

    // Check if bulk questions array or single question
    if (Array.isArray(body.questions)) {
      const createdQuestions = [];
      for (const q of body.questions as BankQuestionInput[]) {
        const created = await addBankQuestion(auth.user.institutionId, bankId, q);
        createdQuestions.push(created);
      }
      return NextResponse.json(
        { success: true, count: createdQuestions.length, questions: createdQuestions },
        { status: 201 }
      );
    }

    // Single question
    const singleQuestion: BankQuestionInput = {
      text: body.text,
      marks: body.marks,
      topic: body.topic,
      difficulty: body.difficulty,
      options: body.options,
    };

    const created = await addBankQuestion(auth.user.institutionId, bankId, singleQuestion);
    return NextResponse.json({ success: true, question: created }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to add question to bank';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
