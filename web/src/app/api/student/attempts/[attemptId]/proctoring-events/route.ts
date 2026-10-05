import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { createProctoringEvent } from '@/lib/proctoring-service';
import { handleApiError } from '@/lib/cbt-service';

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  // 1. Enforce student authentication
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  try {
    const body = await req.json();

    const result = await createProctoringEvent(
      {
        attemptId,
        eventType: body.eventType || body.event_type,
        occurredAt: body.occurredAt || body.occurred_at || body.clientObservedAt || body.client_observed_at,
        clientObservedAt: body.clientObservedAt || body.client_observed_at,
        durationMs: body.durationMs ?? body.duration_ms,
        confidence: body.confidence,
        severity: body.severity,
        evidenceId: body.evidenceId || body.evidence_id,
        metadata: body.metadata || {},
        idempotencyKey: body.idempotencyKey || body.idempotency_key,
      },
      {
        role: 'STUDENT',
        userId: authCheck.auth.user.id,
        institutionId: authCheck.auth.user.institutionId,
      }
    );

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return handleApiError(err, 400);
  }
}
