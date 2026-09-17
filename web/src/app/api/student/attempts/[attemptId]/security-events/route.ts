import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { recordSecurityEvent } from '@/lib/security-service';
import { handleApiError } from '@/lib/cbt-service';
import type { SecurityEventType, SecuritySeverity } from '@/lib/exam-types';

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
    const severity = (body.severity as SecuritySeverity) || undefined;
    const details = body.details || {};

    const ipAddress = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || '127.0.0.1';
    const userAgent = req.headers.get('user-agent') || 'Unknown';

    if (!eventType) {
      return NextResponse.json({ error: 'eventType is required' }, { status: 400 });
    }

    const result = await recordSecurityEvent(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      eventType,
      severity,
      details,
      ipAddress,
      userAgent
    );

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err, 400);
  }
}
