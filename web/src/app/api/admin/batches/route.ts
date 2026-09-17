import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { createBatch, listBatches } from '@/lib/institution-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN', 'TEACHER']);
  if (errorResponse) {
    return errorResponse;
  }

  const { searchParams } = new URL(request.url);
  const departmentId = searchParams.get('departmentId') || undefined;

  const batches = await listBatches(auth.user.institutionId, departmentId);
  return NextResponse.json({ batches, count: batches.length }, { status: 200 });
}

export async function POST(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const body = await request.json();
    const { code, name, departmentId, year } = body;

    if (!code || typeof code !== 'string' || code.trim().length === 0) {
      return NextResponse.json({ error: 'Batch code is required' }, { status: 400 });
    }

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json({ error: 'Batch name is required' }, { status: 400 });
    }

    const batch = await createBatch(
      auth.user.institutionId,
      code,
      name,
      departmentId || null,
      year ? parseInt(year, 10) : undefined,
      auth.user.id
    );

    return NextResponse.json({ success: true, batch }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to create batch';
    const status = msg.includes('unique') || msg.includes('already exists') ? 409 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
