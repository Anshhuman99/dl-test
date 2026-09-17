import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { createDepartment, listDepartments } from '@/lib/institution-service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN', 'TEACHER']);
  if (errorResponse) {
    return errorResponse;
  }

  const departments = await listDepartments(auth.user.institutionId);
  return NextResponse.json({ departments, count: departments.length }, { status: 200 });
}

export async function POST(request: Request) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const body = await request.json();
    const { code, name } = body;

    if (!code || typeof code !== 'string' || code.trim().length === 0) {
      return NextResponse.json({ error: 'Department code is required' }, { status: 400 });
    }

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json({ error: 'Department name is required' }, { status: 400 });
    }

    const dept = await createDepartment(
      auth.user.institutionId,
      code,
      name,
      auth.user.id
    );

    return NextResponse.json({ success: true, department: dept }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to create department';
    const status = msg.includes('unique') || msg.includes('already exists') ? 409 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
