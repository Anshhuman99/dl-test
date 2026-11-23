import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { handleApiError, ServiceError } from '@/lib/cbt-service';
import { checkRateLimit, RateLimitUnavailable } from '@/lib/rate-limit';
import { enforceSecureRequest } from '@/lib/biometric-privacy';
import { recordWebcamSample, webcamSamplingInterval } from '@/lib/webcam-observation';

import { enqueueWebcamFrame, WebcamQueueFull, webcamJobReceipt, webcamQueueEnabled } from '@/lib/webcam-jobs';
import { isProctoringFeatureEnabled } from '@/lib/proctoring-config';
import { isValidUuid } from '@/lib/validation';

const maximumBodyBytes = 175_000;
const jpeg = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ attemptId: string }> },
) {
  const auth = await requireRole(request, ['STUDENT']);
  if (auth.errorResponse) return auth.errorResponse;

  const { attemptId } = await props.params;
  const { id, institutionId } = auth.auth.user;
  try {
    const limit = await checkRateLimit(`webcam:${id}`, Math.ceil(60_000 / webcamSamplingInterval()) + 10, 60_000);
    if (!limit.allowed) return NextResponse.json({ error: 'Too many webcam samples.' }, { status: 429 });
    enforceSecureRequest(request);
    const reader = request.body?.getReader();
    if (!reader) throw new ServiceError('A webcam sample is required.', 400);
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumBodyBytes) {
        void reader.cancel().catch(() => {});
        throw new ServiceError('Webcam sample is too large.', 413);
      }
      chunks.push(value);
    }
    const sample = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (sample?.kind === 'camera-unavailable') {
      return NextResponse.json(await recordWebcamSample(attemptId, institutionId, id, { kind: 'camera-unavailable' }));
    }
    if (sample?.kind !== 'frame' || typeof sample.image !== 'string' || !jpeg.test(sample.image)) {
      throw new ServiceError('A JPEG webcam frame is required.', 400);
    }
    if (webcamQueueEnabled() && isProctoringFeatureEnabled()) {
      const sampleId = request.headers.get('Idempotency-Key') ?? randomUUID();
      if (!isValidUuid(sampleId)) throw new ServiceError('Invalid sample ID.', 400);
      const result = await enqueueWebcamFrame(attemptId, institutionId, id, sampleId, sample.image);
      return NextResponse.json(result, { status: 'jobId' in result ? 202 : 200 });
    }
    return NextResponse.json(await recordWebcamSample(attemptId, institutionId, id, { kind: 'frame', image: sample.image }));
  } catch (error) {
    if (error instanceof WebcamQueueFull) {
      return NextResponse.json({ error: 'Webcam analysis is at capacity.' },
        { status: 503, headers: { 'Retry-After': '2' } });
    }
    if (error instanceof RateLimitUnavailable) return error.response();
    return handleApiError(error, 400);
  }
}

export async function GET(request: NextRequest, props: { params: Promise<{ attemptId: string }> }) {
  if (!webcamQueueEnabled()) return new Response(null, { status: 404 });
  const auth = await requireRole(request, ['STUDENT']);
  if (auth.errorResponse) return auth.errorResponse;

  const { attemptId } = await props.params;
  const job = request.nextUrl.searchParams.get('job');
  if (!isValidUuid(attemptId) || !isValidUuid(job)) return new Response(null, { status: 404 });
  try {
    enforceSecureRequest(request);
    const { id, institutionId } = auth.auth.user;
    const limit = await checkRateLimit(`webcam-receipt:${id}`, 20, 60_000);
    if (!limit.allowed) return new Response(null, { status: 429 });
    return NextResponse.json(await webcamJobReceipt(attemptId, institutionId, id, job),
      { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof RateLimitUnavailable) return error.response();
    return handleApiError(error);
  }
}
