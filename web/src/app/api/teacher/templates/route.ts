import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { createExamTemplate, listExamTemplates } from '@/lib/question-bank-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  const templates = await listExamTemplates(auth.user.institutionId);
  return NextResponse.json({ templates, count: templates.length }, { status: 200 });
}

export async function POST(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;

  try {
    const body = await request.json();
    const {
      title,
      description,
      durationMinutes,
      totalMarks,
      negativeMarking,
      passPercentage,
      targetDepartment,
      targetBatch,
      gradingScale,
      templateData,
    } = body;

    if (!title || typeof title !== 'string' || title.trim().length === 0) {
      return NextResponse.json({ error: 'Title is required for exam template' }, { status: 400 });
    }

    const template = await createExamTemplate(
      auth.user.institutionId,
      auth.user.id,
      {
        title,
        description,
        durationMinutes,
        totalMarks,
        negativeMarking,
        passPercentage,
        targetDepartment,
        targetBatch,
        gradingScale,
        templateData,
      }
    );

    return NextResponse.json({ success: true, template }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to create exam template';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
