import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/auth';
import { createAnnouncement, listAnnouncements } from '@/lib/notification-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { auth, errorResponse } = await requireAuth(request);
  if (errorResponse) return errorResponse;

  const announcements = await listAnnouncements(auth.user.institutionId, {
    role: auth.user.role,
    department: auth.user.department,
    batch: auth.user.batch,
  });

  return NextResponse.json({ announcements, count: announcements.length }, { status: 200 });
}

export async function POST(request: NextRequest) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN', 'TEACHER']);
  if (errorResponse) return errorResponse;

  try {
    const body = await request.json();
    const { title, content, targetRole, targetDepartment, targetBatch } = body;

    if (!title || typeof title !== 'string' || title.trim().length === 0) {
      return NextResponse.json({ error: 'Title is required for announcement' }, { status: 400 });
    }
    if (!content || typeof content !== 'string' || content.trim().length === 0) {
      return NextResponse.json({ error: 'Content is required for announcement' }, { status: 400 });
    }

    const announcement = await createAnnouncement(
      auth.user.institutionId,
      auth.user.id,
      { title, content, targetRole, targetDepartment, targetBatch }
    );

    return NextResponse.json({ success: true, announcement }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to create announcement';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
