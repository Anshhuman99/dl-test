import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { updateUserStatus } from '@/lib/institution-service';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  props: { params: Promise<{ userId: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  const { userId } = await props.params;

  try {
    const body = await request.json();
    const { status, reason } = body;

    if (!status || !['ACTIVE', 'SUSPENDED', 'PENDING'].includes(status)) {
      return NextResponse.json(
        { error: 'Invalid status. Allowed: ACTIVE, SUSPENDED, PENDING' },
        { status: 400 }
      );
    }

    const result = await updateUserStatus({
      institutionId: auth.user.institutionId,
      actorId: auth.user.id,
      userId,
      status,
      reason,
    });

    return NextResponse.json({ success: true, status: result.status }, { status: 200 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to update user status';
    const statusCode = msg.includes('not found') ? 404 : 500;
    return NextResponse.json({ error: msg }, { status: statusCode });
  }
}
