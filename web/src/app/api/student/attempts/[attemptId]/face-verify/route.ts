import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { verifyAttemptFace } from '@/lib/face-service';
import { handleApiError } from '@/lib/cbt-service';
import { getRateLimiter } from '@/lib/rate-limit';

const ALLOWED_VERIFICATION_TYPES = new Set(['PRE_EXAM', 'PERIODIC', 'POST_EXAM']);
const idempotencyStore = new Map<string, { result: unknown; timestamp: number }>();

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  // Rate Limiting Protection (Finding 13)
  const rateLimiter = getRateLimiter();
  const rateLimitKey = `face-verify:${authCheck.auth.user.id}:${attemptId}`;
  const rateLimitResult = rateLimiter.check(rateLimitKey, 30, 60000);
  if (!rateLimitResult.allowed) {
    return NextResponse.json(
      { error: 'Too many face verification requests. Please wait before retrying.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(Math.ceil(rateLimitResult.resetMs / 1000)),
          'X-RateLimit-Limit': String(rateLimitResult.limit),
          'X-RateLimit-Remaining': '0',
        },
      }
    );
  }

  // Idempotency Protection (Finding 13)
  const idempotencyKey = req.headers.get('idempotency-key') || req.headers.get('x-idempotency-key');
  if (idempotencyKey) {
    const cached = idempotencyStore.get(idempotencyKey);
    if (cached && Date.now() - cached.timestamp < 120000) {
      return NextResponse.json({ verification: cached.result, idempotentReplay: true });
    }
  }

  try {
    const body = await req.json();
    const snapshotData = body.snapshotData || body.snapshot_data;
    const verificationType = body.verificationType || body.verification_type || 'PRE_EXAM';

    // Strict verificationType validation (Finding 16)
    if (!ALLOWED_VERIFICATION_TYPES.has(verificationType)) {
      return NextResponse.json(
        { error: `Invalid verificationType "${verificationType}". Allowed: PRE_EXAM, PERIODIC, POST_EXAM.` },
        { status: 400 }
      );
    }

    const verification = await verifyAttemptFace(
      attemptId,
      authCheck.auth.user.institutionId,
      authCheck.auth.user.id,
      snapshotData,
      verificationType
    );

    if (idempotencyKey) {
      idempotencyStore.set(idempotencyKey, { result: verification, timestamp: Date.now() });
    }

    return NextResponse.json({ verification });
  } catch (err) {
    return handleApiError(err, 400);
  }
}
