import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { cloneExam } from '@/lib/question-bank-service';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ examId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const { examId } = await props.params;

  try {
    let newTitle: string | undefined;
    try {
      const body = await request.json();
      if (typeof body.title === 'string' && body.title.trim().length > 0) {
        newTitle = body.title.trim();
      }
    } catch {
      // Body is optional
    }

    const result = await cloneExam(
      auth.user.institutionId,
      auth.user.id,
      examId,
      newTitle
    );

    return NextResponse.json({ success: true, exam: result }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to clone exam';
    const statusCode = msg.includes('not found') ? 404 : 500;
    return NextResponse.json({ error: msg }, { status: statusCode });
  }
}
