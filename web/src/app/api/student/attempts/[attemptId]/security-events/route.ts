import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { recordSecurityEvent } from '@/lib/security-service';
import { handleApiError } from '@/lib/cbt-service';
import type { SecurityEventType } from '@/lib/exam-types';

const candidateEvents = new Set<SecurityEventType>([
  'TAB_BLUR', 'FULLSCREEN_EXIT', 'CLIPBOARD_COPY', 'CLIPBOARD_PASTE',
  'CONTEXT_MENU', 'RESTRICTED_KEY', 'NETWORK_DISCONNECT', 'NETWORK_RECONNECT',
  'SUSPICIOUS_NAVIGATION', 'HEARTBEAT',
]);

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const body = await req.json();
    const eventType = (body.eventType || body.event_type) as SecurityEventType;
    const details = body.details || {};

    const ipAddress = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || '127.0.0.1';
    const userAgent = req.headers.get('user-agent') || 'Unknown';

    if (!candidateEvents.has(eventType)) {
      return NextResponse.json({ error: 'Invalid candidate event type' }, { status: 400 });
    }
    if (body.severity !== undefined || typeof details !== 'object' || Array.isArray(details) || JSON.stringify(details).length > 4096) {
      return NextResponse.json({ error: 'Invalid event details or severity' }, { status: 400 });
    }

    const result = await recordSecurityEvent(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      eventType,
      undefined,
      { ...details, source: 'candidate_reported' },
      ipAddress,
      userAgent
    );

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err, 400);
  }
}
