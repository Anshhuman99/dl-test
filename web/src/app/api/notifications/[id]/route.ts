import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { markNotificationAsRead } from '@/lib/notification-service';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  const { auth, errorResponse } = await requireAuth(request);
  if (errorResponse) return errorResponse;

  const { id } = await props.params;

  const updated = await markNotificationAsRead(
    auth.user.institutionId,
    auth.user.id,
    id
  );

  if (!updated) {
    return NextResponse.json({ error: 'Notification not found' }, { status: 404 });
  }

  return NextResponse.json({ success: true, message: 'Marked as read' }, { status: 200 });
}
