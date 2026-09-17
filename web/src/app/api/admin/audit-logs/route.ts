import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getAdminAuditLogs } from '@/lib/institution-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const actorId = searchParams.get('actorId') || undefined;
  const action = searchParams.get('action') || undefined;
  const targetType = searchParams.get('targetType') || undefined;
  const searchQuery = searchParams.get('searchQuery') || undefined;
  const fromDate = searchParams.get('fromDate') || undefined;
  const toDate = searchParams.get('toDate') || undefined;
  const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : 50;
  const offset = searchParams.get('offset') ? parseInt(searchParams.get('offset')!, 10) : 0;

  try {
    const { logs, total } = await getAdminAuditLogs({
      institutionId: auth.user.institutionId,
      actorId,
      action,
      targetType,
      searchQuery,
      fromDate,
      toDate,
      limit,
      offset,
    });

    return NextResponse.json({ logs, total, count: logs.length }, { status: 200 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to query audit logs';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
