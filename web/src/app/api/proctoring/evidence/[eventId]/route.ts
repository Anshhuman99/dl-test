import { requireRole } from '@/lib/auth';
import { enforceSecureRequest } from '@/lib/biometric-privacy';
import { handleApiError, ServiceError } from '@/lib/cbt-service';
import { attachEvidence, deleteEvidence, maxClipBytes, retrieveEvidence } from '@/lib/proctor-evidence';
import { checkRateLimit, RateLimitUnavailable } from '@/lib/rate-limit';

type Context = { params: Promise<{ eventId: string }> };

async function evidenceId(context: Context) {
  const { eventId } = await context.params;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(eventId)) {
    throw new ServiceError('Evidence not found.', 404);
  }
  return eventId;
}

export async function GET(request: Request, context: Context) {
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) return errorResponse;
  try {
    enforceSecureRequest(request);
    const { media, contentType } = await retrieveEvidence(auth.user.institutionId, auth.user.id, await evidenceId(context));
    return new Response(media, { headers: {
      'Content-Type': contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    } });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request, context: Context) {
  const { auth, errorResponse } = await requireRole(request, ['STUDENT']);
  if (errorResponse) return errorResponse;
  try {
    enforceSecureRequest(request);
    const id = await evidenceId(context);
    if (!(await checkRateLimit(`evidence:${auth.user.id}`, 30, 60_000)).allowed) {
      throw new ServiceError('Too many evidence uploads.', 429);
    }
    if (request.headers.get('content-type')?.split(';')[0] !== 'video/webm') {
      throw new ServiceError('A short WebM clip is required.', 415);
    }
    const reader = request.body?.getReader();
    if (!reader) throw new ServiceError('Missing evidence payload.', 400);
    const chunks = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxClipBytes) {
        void reader.cancel().catch(() => {});
        throw new ServiceError('Evidence clip is too large.', 413);
      }
      chunks.push(value);
    }
    const saved = await attachEvidence(auth.user.institutionId, auth.user.id, id, 'clip', Buffer.concat(chunks));
    if (!saved) throw new ServiceError('Evidence capture is unavailable for this observation.', 404);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof RateLimitUnavailable) return error.response();
    return handleApiError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) return errorResponse;
  try {
    enforceSecureRequest(request);
    await deleteEvidence(auth.user.institutionId, auth.user.id, await evidenceId(context));
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleApiError(error);
  }
}
