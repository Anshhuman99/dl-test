import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getAttemptReverificationPrompt, verifyAttemptFace } from '@/lib/face-service';
import { handleApiError } from '@/lib/cbt-service';
import { checkRateLimit, RateLimitUnavailable } from '@/lib/rate-limit';
import { claimProctoringState } from '@/lib/shared-proctoring-state';
import { enforceSecureRequest } from '@/lib/biometric-privacy';

const ALLOWED_VERIFICATION_TYPES = new Set(['PRE_EXAM', 'PERIODIC', 'POST_EXAM']);
type Verification = Awaited<ReturnType<typeof verifyAttemptFace>>;
const idempotencyStore = new Map<string, { result: Verification; timestamp: number }>();

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;
  const { institutionId, id } = authCheck.auth.user;
  try {
    const prompt = await getAttemptReverificationPrompt(attemptId, institutionId, id);
    return NextResponse.json({ prompt }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return handleApiError(err, 500);
  }
}

export async function POST(
  req: NextRequest,
  props: { params: Promise<{ attemptId: string }> }
) {
  const authCheck = await requireRole(req, ['STUDENT']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  const { attemptId } = await props.params;

  let shared: Awaited<ReturnType<typeof claimProctoringState<Verification>>>;
  try {
    // Rate Limiting Protection (Finding 13)
    const rateLimitKey = `face-verify:${authCheck.auth.user.id}:${attemptId}`;
    const rateLimitResult = await checkRateLimit(rateLimitKey, 30, 60000);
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

    enforceSecureRequest(req);
    const { institutionId, id: userId } = authCheck.auth.user;
    const headerKey = req.headers.get('idempotency-key') || req.headers.get('x-idempotency-key');
    const idempotencyKey = headerKey && headerKey.length <= 128
      ? JSON.stringify([institutionId, userId, attemptId, headerKey]) : null;
    const headers = { 'Cache-Control': 'no-store' };
    if (idempotencyKey) {
      const digest = createHash('sha256').update(idempotencyKey).digest('hex');
      shared = await claimProctoringState<Verification>('verify', digest, institutionId, userId, 120_000);
      const cached = shared ? undefined : idempotencyStore.get(idempotencyKey);
      const verification = shared?.value ?? (cached && Date.now() - cached.timestamp < 120_000
        ? cached.result : undefined);
      if (verification) {
        return NextResponse.json({ verification, idempotentReplay: true }, { headers });
      }
    }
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
      institutionId,
      userId,
      snapshotData,
      verificationType
    );

    if (shared) {
      // A completed verification remains valid if the short-lived replay cache is unavailable.
      await shared.complete(verification).catch(() => {});
      shared = undefined;
    } else if (idempotencyKey) {
      if (idempotencyStore.size >= 2048) {
        const oldest = idempotencyStore.keys().next().value;
        if (oldest !== undefined) idempotencyStore.delete(oldest);
      }
      idempotencyStore.set(idempotencyKey, { result: verification, timestamp: Date.now() });
    }

    return NextResponse.json({ verification }, { headers });
  } catch (err) {
    if (err instanceof RateLimitUnavailable) return err.response();
    return handleApiError(err, 400);
  } finally {
    await shared?.complete().catch(() => {});
  }
}
