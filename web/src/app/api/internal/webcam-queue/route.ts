import { timingSafeEqual } from 'node:crypto';
import { processWebcamJob, pruneWebcamJobs, webcamQueueEnabled, webcamQueueMetrics } from '@/lib/webcam-jobs';

function authorized(request: Request) {
  const token = process.env.DI_INTERNAL_WEBCAM_TOKEN;
  const received = request.headers.get('X-DI-Webcam-Token');
  return token && token.length === 64 && received && /^[a-f0-9]{64}$/.test(received) &&
    timingSafeEqual(Buffer.from(token), Buffer.from(received));
}

export async function POST(request: Request) {
  if (!authorized(request) || !webcamQueueEnabled()) return new Response(null, { status: 404 });
  return new Response(null, { status: await processWebcamJob() ? 200 : 204 });
}

export async function GET(request: Request) {
  if (!authorized(request) || !webcamQueueEnabled()) return new Response(null, { status: 404 });
  await pruneWebcamJobs();
  return Response.json({ ...await webcamQueueMetrics(), cpu: process.cpuUsage(), rssBytes: process.memoryUsage.rss() });
}
