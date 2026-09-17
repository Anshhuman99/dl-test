import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import {
  listUserNotifications,
  markAllNotificationsAsRead,
} from '@/lib/notification-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { auth, errorResponse } = await requireAuth(request);
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const unreadOnly = searchParams.get('unreadOnly') === 'true';
  const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : 50;

  const result = await listUserNotifications(
    auth.user.institutionId,
    auth.user.id,
    { unreadOnly, limit }
  );

  return NextResponse.json({ ...result, count: result.notifications.length }, { status: 200 });
}

export async function POST(request: NextRequest) {
  const { auth, errorResponse } = await requireAuth(request);
  if (errorResponse) return errorResponse;

  const updatedCount = await markAllNotificationsAsRead(
    auth.user.institutionId,
    auth.user.id
  );

  return NextResponse.json({ success: true, markedRead: updatedCount }, { status: 200 });
}
