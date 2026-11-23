import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import { connect, type AddressInfo } from 'node:net';
import { availableParallelism, platform, arch, totalmem } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createSession } from '../lib/auth';
import { decodeTemplate, encodeTemplate } from '../lib/biometric-privacy';
import { addQuestion, createExam, publishExam } from '../lib/cbt-service';
import { getDatabasePool, closeDatabasePool } from '../lib/db';
import { initDatabase } from '../lib/db-schema';
import { enrollStudentFace, signTemplate, type BiometricTemplate } from '../lib/face-service';

const Socket = createRequire(import.meta.url)('ws');
const runDir = process.env.SIMULATION_RUN_DIR;
const target = Number(process.env.SIMULATION_WEB_PORT || '3231');
const count = Number(process.argv.slice(2).find(arg => !arg.startsWith('--')) || 100);
const scale = process.argv.includes('--scale');
const optimized = process.argv.includes('--optimized');
const tiers = [100, 250, 500, 750, 1000];
const interval = Number(process.env.PROCTORING_SAMPLE_INTERVAL_MS || 1000);
const biometricWindowMs = Number(process.env.SIMULATION_BIOMETRIC_WINDOW_MS || 6800);
const db = new URL(process.env.DATABASE_URL || 'postgresql://localhost/invalid');
if (!runDir || !['localhost', '127.0.0.1'].includes(db.hostname) || !(scale ? /^\/di_v060_[a-z0-9_]+$/ : /^\/di_v056_[a-z0-9_]+$/).test(db.pathname)) {
  throw new Error('Use a dedicated loopback database named di_v056_* (or di_v060_* for --scale) and a temporary simulation directory.');
}
if (!(scale ? tiers.includes(count) : Number.isInteger(count) && count >= 1 && count <= 100) || !Number.isInteger(target) ||
    target < 1024 || target > 65535 || !Number.isInteger(interval) || interval < 500 || interval > 5000 ||
    !Number.isInteger(biometricWindowMs) || biometricWindowMs < 0 || biometricWindowMs > 120_000) {
  throw new Error('Invalid simulation size, local application port, timing, or sample interval.');
}
if (process.env.PROCTORING_RETENTION_ENABLED !== 'false') {
  throw new Error('Disable the retention scheduler on the isolated simulation application.');
}

const pool = getDatabasePool();
const pids = {
  web: readPids(process.env.SIMULATION_WEB_PID_FILES, 'web.pid'),
  face: readPids(process.env.SIMULATION_FACE_PID_FILES, 'face.pid'),
  postgres: readPids(undefined, 'pg/postmaster.pid'),
  ...(process.env.SIMULATION_PROCTOR_PID_FILES
    ? { proctor: readPids(process.env.SIMULATION_PROCTOR_PID_FILES, 'proctor.pid') } : {}),
  ...(process.env.SIMULATION_REDIS_PID_FILES
    ? { redis: readPids(process.env.SIMULATION_REDIS_PID_FILES, 'redis.pid') } : {}),
  ...(process.env.SIMULATION_GATEWAY_PID_FILES
    ? { gateway: readPids(process.env.SIMULATION_GATEWAY_PID_FILES, 'gateway.pid') } : {}),
};

function readPids(configured: string | undefined, fallback: string) {
  const ids = (configured || fallback).split(',').map(file =>
    Number(readFileSync(join(runDir!, file), 'utf8').split('\n')[0]),
  );
  if (ids.some(id => !Number.isSafeInteger(id) || id < 1)) throw new Error('Invalid process IDs.');
  return ids;
}
const png = readFileSync(join(runDir, 'match.b64'), 'utf8');
const jpeg = 'data:image/jpeg;base64,' + readFileSync(join(runDir, 'webcam.jpg')).toString('base64');
const absentFrame = optimized
  ? 'data:image/jpeg;base64,' + readFileSync(join(runDir, 'empty.jpg')).toString('base64') : '';
const reference = readFileSync(join(runDir, 'reference.b64'), 'utf8');
const proxyBytes = { httpRequestBody: 0, httpResponseBody: 0, socketIngress: 0, socketEgress: 0 };
const totals = new Map<string, { ok: number; failed: number; failures: Record<string, number>; times: number[] }>();
const receivers = Array.from({ length: 4 }, () => new Map<string, number>());
const wsClients: { terminate(): void }[] = [];
const resources: { atMs: number; systems: Record<string, { cpuPercent: number; rssMiB: number }> }[] = [];
const dbProbeMs: number[] = [];
let dbProbeFailures = 0;
let samplingSince = 0;

const proxyAgent = new http.Agent({ keepAlive: true, maxSockets: optimized ? 64 : 256 });
const clientAgent = new https.Agent({ keepAlive: true, maxSockets: optimized ? 64 : 256 });
const proctorProxyAgent = new http.Agent({ keepAlive: true, maxSockets: 48 });
const proctorClientAgent = new https.Agent({ keepAlive: true, maxSockets: 48 });
const isBiometric = (path: string | undefined) =>
  optimized && /\/(webcam-observations|face-verify)$/.test(path || '');
const proxy = https.createServer({
  cert: readFileSync(join(runDir, 'cert.pem')),
  key: readFileSync(join(runDir, 'key.pem')),
}, (request, response) => {
  const upstream = http.request({
    host: '127.0.0.1', port: target, method: request.method, path: request.url, agent: isBiometric(request.url) ? proctorProxyAgent : proxyAgent,
    headers: { ...request.headers, 'x-forwarded-proto': 'https', 'x-forwarded-for': '127.0.0.1' },
  }, incoming => {
    response.writeHead(incoming.statusCode || 502, incoming.headers);
    incoming.on('data', chunk => { proxyBytes.httpResponseBody += chunk.length; });
    incoming.pipe(response);
  });
  request.on('data', chunk => { proxyBytes.httpRequestBody += chunk.length; });
  request.on('aborted', () => upstream.destroy());
  upstream.on('error', () => {
    if (!response.headersSent) response.statusCode = 502;
    response.end();
  });
  request.pipe(upstream);
});
proxy.keepAliveTimeout = 60_000;
proxy.headersTimeout = 65_000;
proxy.on('upgrade', (request: IncomingMessage, socket, head) => {
  if (!request.url?.startsWith('/live-proctor/')) { socket.destroy(); return; }
  const upstream = connect(target, '127.0.0.1', () => {
    const headers = Object.entries(request.headers)
      .flatMap(([name, value]) => value === undefined ? [] : [`${name}: ${value}`]);
    upstream.write(`GET ${request.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`);
    if (head.length) upstream.write(head);
    socket.on('data', chunk => { proxyBytes.socketIngress += chunk.length; });
    upstream.on('data', chunk => { proxyBytes.socketEgress += chunk.length; });
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  socket.on('error', () => upstream.destroy());
  socket.on('close', () => upstream.destroy());
  upstream.on('error', () => socket.destroy());
  upstream.on('close', () => socket.destroy());
});

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(2)) : null;
}
function distribution(values: number[]) {
  return { samples: values.length, p50: percentile(values, .5), p95: percentile(values, .95), max: percentile(values, 1) };
}
function bucketFor(name: string) {
  let metric = totals.get(name);
  if (!metric) {
    metric = { ok: 0, failed: 0, failures: {}, times: [] };
    totals.set(name, metric);
  }
  return metric;
}
function recordFailure(category: string, status: string) {
  const metric = bucketFor(category);
  metric.failed += 1;
  metric.failures[status] = (metric.failures[status] || 0) + 1;
}

async function request(
  origin: string, token: string, category: string, pathname: string,
  body?: object, method = 'POST', key?: string,
) {
  const started = performance.now();
  const metric = bucketFor(category);
  const retries = optimized && ['start', 'answer', 'deadline', 'markerEvent', 'submit', 'biometric'].includes(category)
    ? 3 : 1;
  let failure = 'Unknown';
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const payload = body && JSON.stringify(body);
      const { status, data } = await new Promise<{ status: number; data: string }>((resolve, reject) => {
        const outgoing = https.request(origin + pathname, {
          method,
          agent: isBiometric(pathname) ? proctorClientAgent : clientAgent,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...(method === 'POST' ? { 'Content-Length': Buffer.byteLength(payload || '') } : {}),
            ...(key ? { 'Idempotency-Key': key } : {}),
          },
          signal: AbortSignal.timeout(20_000),
        }, incoming => {
          const chunks: Buffer[] = [];
          incoming.on('data', chunk => chunks.push(chunk));
          incoming.on('error', reject);
          incoming.on('end', () => resolve({
            status: incoming.statusCode || 502,
            data: Buffer.concat(chunks).toString('utf8'),
          }));
        });
        outgoing.on('error', reject);
        outgoing.end(payload);
      });
      if (status < 200 || status >= 300) {
        failure = String(status);
        if (status < 500) break;
      } else {
        const result = JSON.parse(data);
        metric.ok += 1;
        metric.times.push(performance.now() - started);
        return result;
      }
    } catch (error) {
      failure = (error as NodeJS.ErrnoException)?.code || (error instanceof Error ? error.name : 'Unknown');
    }
    if (attempt + 1 < retries) {
      bucketFor(category + 'Retry').failed++;
      await sleep(200 * (attempt + 1) + Math.random() * 250);
    }
  }
  recordFailure(category, failure);
  return null;
}

function monitor(origin: string, exam: string, token: string, index: number) {
  return new Promise<void>((resolve, reject) => {
    const ws = new Socket(origin.replace('https:', 'wss:') + '/live-proctor/' + exam, {
      headers: { Origin: origin, Cookie: `di_session=${token}` }, handshakeTimeout: 10000,
    });
    wsClients.push(ws);
    ws.once('open', resolve);
    ws.on('error', reject);
    ws.on('message', (payload: Buffer) => {
      const message = JSON.parse(payload.toString());
      if (message.type === 'event' && !receivers[index].has(message.event.id)) {
        receivers[index].set(message.event.id, Date.now());
      }
    });
  });
}

let statisticsInFlight = false;
async function sampleResources() {
  if (statisticsInFlight) return;
  statisticsInFlight = true;
  const started = performance.now();
  try {
    const [, processList] = await Promise.all([
      pool.query('SELECT 1').then(() => { dbProbeMs.push(performance.now() - started); }).catch(() => { dbProbeFailures++; }),
      promisify(execFile)('ps', ['-axo', 'pid=,ppid=,pcpu=,rss=']),
    ]);
    const rows = processList.stdout.trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
    const systems = Object.fromEntries(Object.entries(pids).map(([name, ids]) => {
      const family = new Set(ids);
      let found = true;
      while (found) {
        found = false;
        for (const [id, parent] of rows) {
          if (family.has(parent) && !family.has(id)) {
            family.add(id);
            found = true;
          }
        }
      }
      let cpuPercent = 0;
      let rssMiB = 0;
      for (const [id, , cpu, rss] of rows) {
        if (family.has(id)) { cpuPercent += cpu; rssMiB += rss / 1024; }
      }
      return [name, { cpuPercent, rssMiB }];
    }));
    resources.push({ atMs: Math.round(started - samplingSince), systems });
  } finally {
    statisticsInFlight = false;
  }
}

async function simulate(origin: string) {
  await initDatabase(pool);
  const runId = randomUUID().slice(0, 8);
  const release = optimized ? 'v0.6.1 performance optimization' : scale ? 'v0.6' : 'v0.5.6';
  const { rows: [tenant] } = await pool.query(
    'INSERT INTO institutions (name, slug) VALUES ($1, $2) RETURNING id',
    [`Isolated ${release} simulation`, 'simulation-' + runId],
  );
  if (optimized) {
    await pool.query("INSERT INTO proctoring_privacy_policies (institution_id, evidence_mode) VALUES ($1, 'snapshot')", [tenant.id]);
  }
  const { rows: [teacher] } = await pool.query(
    `INSERT INTO users(institution_id,email,name,password_hash,role)
     VALUES ($1,$2,'Simulation invigilator','unusable','TEACHER') RETURNING id`,
    [tenant.id, runId + '-invigilator@example.test'],
  );
  const { rows: students } = await pool.query<{ id: string }>(
    `INSERT INTO users(institution_id, email, name, password_hash, role)
     SELECT $1, $2 || '-' || n || '@example.test', 'Candidate ' || n, 'unusable', 'STUDENT'
     FROM generate_series(1, $3::int) AS n RETURNING id`,
    [tenant.id, runId, count],
  );
  await enrollStudentFace(students[0].id, tenant.id, reference);
  const { rows: [profile] } = await pool.query('SELECT face_features FROM student_face_profiles WHERE user_id = $1', [students[0].id]);
  const template = decodeTemplate(profile.face_features, tenant.id, students[0].id) as BiometricTemplate;
  for (const { id } of students.slice(1)) {
    const templateId = randomUUID();
    const signed = {
      ...template, templateId, template_id: templateId,
      signature: signTemplate(templateId, id, tenant.id, template.embedding, template.modelName),
    };
    await pool.query(
      `INSERT INTO student_face_profiles (institution_id,user_id,photo_data,face_features)
       VALUES ($1,$2,'',$3)`,
      [tenant.id, id, encodeTemplate(signed, tenant.id, id)],
    );
  }
  const candidates = await Promise.all(students.map(async student => ({
    id: student.id, token: await createSession(student.id), attemptId: '', deadline: '',
  })));
  const examiner = await createSession(teacher.id);
  const exam = await createExam(tenant.id, teacher.id, {
    title: `${release} controlled simulation`, instructions: 'Synthetic candidates and sample images.',
    durationMinutes: 30, totalMarks: 5, negativeMarking: 0,
    startsAt: new Date(Date.now() - 60000).toISOString(),
    endsAt: new Date(Date.now() + 3600000).toISOString(),
  });
  for (let i = 0; i < 5; i++) {
    await addQuestion(exam.id, tenant.id, {
      text: 'Simulation question ' + (i + 1), marks: 1,
      options: [
        { label: 'A', text: 'First', isCorrect: true }, { label: 'B', text: 'Second', isCorrect: false },
        { label: 'C', text: 'Third', isCorrect: false }, { label: 'D', text: 'Fourth', isCorrect: false },
      ],
    });
  }
  const { rows: questions } = await pool.query<{ question_id: string; option_id: string }>(
    `SELECT q.id AS question_id, o.id AS option_id FROM questions q
       JOIN question_options o ON o.question_id = q.id
      WHERE q.exam_id = $1 AND o.label = 'A' ORDER BY q.position`, [exam.id],
  );
  await publishExam(exam.id, tenant.id);
  await Promise.all(receivers.map((_, i) => monitor(origin, exam.id, examiner, i)));
  await request(origin, examiner, 'monitoringSnapshot', `/api/teacher/exams/${exam.id}/proctor`, undefined, 'GET');
  const baselineBytes = { ...proxyBytes };

  samplingSince = performance.now();
  const sampler = setInterval(() => void sampleResources().catch(() => {}), 1000);
  let rosterInFlight: Promise<unknown[]> | null = null;
  const monitorPolling = setInterval(() => {
    if (rosterInFlight) return;
    rosterInFlight = Promise.all(receivers.map(() =>
      request(origin, examiner, 'monitoringSnapshot', `/api/teacher/exams/${exam.id}/proctor`, undefined, 'GET'),
    )).finally(() => { rosterInFlight = null; });
  }, 5000);
  void sampleResources().catch(() => {});
  let activeAtStart = 0;
  let matches = 0;
  let correctSubmissions = 0;
  let correctDeadlines = 0;
  const acceptedJobs = new Set<string>();
  const requiredEvidence = new Set<string>();
  const markerIds = new Map<string, number>();
  try {
    await Promise.all(candidates.map(async (candidate, index) => {
      if (scale && index >= 100) await sleep(Math.floor(index / 100) * 200);
      const result = await request(origin, candidate.token, 'start', `/api/student/exams/${exam.id}/start`);
      if (result?.attempt?.id) {
        candidate.attemptId = result.attempt.id;
        candidate.deadline = result.attempt.expiresAt;
      }
    }));
    activeAtStart = candidates.filter(candidate => candidate.attemptId).length;
    console.log(`${activeAtStart}/${count} simulated candidates active across ${receivers.length} invigilator sockets.`);
    const base = performance.now();
    const scheduled = (ms: number) => sleep(Math.max(0, base + ms - performance.now()));

    await Promise.all(candidates.filter(candidate => candidate.attemptId).map(async (candidate, index) => {
      const offset = index * (optimized ? 2400 : 850) / count;
      const path = `/api/student/attempts/${candidate.attemptId}`;
      const answers = async () => {
        for (const [i, question] of questions.entries()) {
          await scheduled(offset + i * (optimized ? 2800 : 1400));
          await request(origin, candidate.token, 'answer', path + '/answers', {
            questionId: question.question_id, selectedOptionId: question.option_id, isFlagged: false,
          });
        }
      };
      const events = async () => {
        for (const wave of [750, 3500, 6500]) {
          await scheduled(offset + wave);
          const sentAt = Date.now();
          const result = await request(origin, candidate.token, 'markerEvent', path + '/proctoring-events', {
            eventType: 'SYSTEM_WARNING', durationMs: 2000, idempotencyKey: randomUUID(),
            metadata: { warning: 'simulation' },
          });
          if (result?.event?.id) markerIds.set(result.event.id, sentAt);
        }
      };
      const identity = async () => {
        await scheduled(index * biometricWindowMs / count);
        const result = await request(origin, candidate.token, 'biometric', path + '/face-verify', {
          verificationType: 'PERIODIC', snapshotData: png,
        }, 'POST', optimized ? randomUUID() : undefined);
        if (result?.verification?.isVerified) matches += 1;
      };
      const webcam = async () => {
        const phase = index * interval / count;
        await scheduled(phase);
        const evidenceFixture = optimized && index % 20 === 0;
        if (evidenceFixture) requiredEvidence.add(candidate.attemptId);
        // Match the browser's one-at-a-time pacing. Sample a real fixture image.
        for (let i = 0; i < 9; i++) {
          const at = performance.now();
          const result = await request(origin, candidate.token, i < 5 ? 'webcamFrame' : 'cameraSignal', path + '/webcam-observations',
            i < 5 ? { kind: 'frame', image: evidenceFixture && i < 2 ? absentFrame : jpeg } : { kind: 'camera-unavailable' },
            'POST', optimized ? randomUUID() : undefined);
          if (result?.jobId) acceptedJobs.add(result.jobId);
          if (i < 8) {
            if (optimized) await scheduled(phase + (i + 1) * interval);
            else await sleep(Math.max(0, interval - (performance.now() - at)));
          }
        }
      };
      const deadline = async () => {
        if (!optimized) return;
        await scheduled(10_000 + index * 6000 / count);
        const result = await request(origin, candidate.token, 'deadline', path, undefined, 'GET');
        if (result?.attempt?.expiresAt === candidate.deadline && result.attempt.status === 'IN_PROGRESS') correctDeadlines++;
      };
      await Promise.all([answers(), events(), identity(), webcam(), deadline()]);
    }));
    await Promise.all(candidates.filter(candidate => candidate.attemptId).map(async (candidate, index) => {
      if (optimized) await sleep(index * 2500 / count);
      const result = await request(origin, candidate.token, 'submit', `/api/student/attempts/${candidate.attemptId}/submit`);
      if (Number(result?.result?.score) === questions.length) correctSubmissions += 1;
    }));
    if (optimized) {
      const drainDeadline = performance.now() + 65_000;
      while (performance.now() < drainDeadline) {
        const { rowCount } = await pool.query("SELECT 1 FROM webcam_jobs WHERE institution_id = $1 AND status = 'pending' LIMIT 1", [tenant.id]);
        if (!rowCount) break;
        await sleep(250);
      }
    }
  } finally {
    clearInterval(sampler);
    clearInterval(monitorPolling);
    await rosterInFlight;
  }
  const queue = optimized ? (await pool.query(
    `SELECT status, count(*)::int AS count,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY queue_wait_ms) AS queue_p95_ms,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY processing_ms) AS processing_p95_ms
       FROM webcam_jobs WHERE institution_id = $1 GROUP BY status`, [tenant.id],
  )).rows : [];
  const { rows: [submissionAudit] } = await pool.query(
    `SELECT count(*) FILTER (WHERE status = 'SUBMITTED' AND score = $3)::int AS correct
       FROM exam_attempts WHERE institution_id = $1 AND exam_id = $2`, [tenant.id, exam.id, questions.length],
  );
  const { rows: snapshotRows } = await pool.query<{ attempt_id: string; persist_ms: number }>(
    `SELECT event.attempt_id,
            extract(epoch FROM (event.metadata->>'evidenceChangedAt')::timestamptz - event.server_created_at)::float8 * 1000 AS persist_ms
       FROM proctoring_events event
       JOIN proctoring_evidence evidence ON evidence.event_id = event.evidence_id AND evidence.institution_id = event.institution_id
       WHERE event.institution_id = $1 AND event.event_type = 'FACE_ABSENT' AND evidence.kind = 'snapshot'
         AND EXISTS (
           SELECT 1 FROM proctoring_privacy_audit audit WHERE audit.institution_id = event.institution_id
             AND audit.subject_id = event.id AND audit.action = 'EVIDENCE_CAPTURED'
         )`, [tenant.id],
  );
  const storedEvidence = new Set(snapshotRows.map(row => row.attempt_id).filter(id => requiredEvidence.has(id))).size;
  const { rows: [candidateCoverage] } = optimized ? await pool.query<{ complete: number }>(
    `SELECT count(*)::int AS complete FROM (
       SELECT attempt_id FROM webcam_jobs WHERE institution_id = $1
       GROUP BY attempt_id HAVING count(*) = 5 AND bool_and(status = 'done')
     ) completed`, [tenant.id],
  ) : { rows: [{ complete: 0 }] };

  const { rows: [persisted] } = await pool.query(
    `SELECT count(*)::int AS count, count(*) FILTER (WHERE sa.selected_option_id = q.correct)::int AS correct
       FROM student_answers sa JOIN exam_attempts a ON a.id = sa.attempt_id
       JOIN (SELECT question_id, id AS correct FROM question_options WHERE label = 'A') q ON q.question_id = sa.question_id
      WHERE a.institution_id = $1 AND a.exam_id = $2`, [tenant.id, exam.id],
  );
  const { rows: recorded } = await pool.query<{
    id: string; event_type: string; attempt_id: string; server_created_at: Date; recovered: boolean;
  }>(
    `SELECT e.id, e.event_type, e.attempt_id, e.server_created_at,
            COALESCE(e.metadata->'isRecovery' = 'true'::jsonb, false) AS recovered
       FROM proctoring_events e
       JOIN exam_attempts a ON a.id = e.attempt_id AND a.institution_id = e.institution_id
      WHERE a.institution_id = $1 AND a.exam_id = $2`, [tenant.id, exam.id],
  );
  // Give all subscribed clients a short opportunity to drain, then reconcile by event ID.
  for (let i = 0; i < 20 && receivers.some(receiver => recorded.some(event => !receiver.has(event.id))); i++) {
    await sleep(100);
  }
  const observed = Object.fromEntries([...new Set(recorded.map(event => event.event_type))].map(
    type => [type, recorded.filter(event => event.event_type === type).length],
  ));
  const observationCoverage = Object.fromEntries(['FACE_PRESENT', 'FACE_VERIFIED', 'CAMERA_LOST'].map(type =>
    [type, new Set(recorded.filter(event => event.event_type === type && !event.recovered).map(event => event.attempt_id)).size],
  ));
  const committed = new Set(recorded.map(event => event.id));
  const deliveries = receivers.map(receiver => {
    const timings = recorded.flatMap(event => {
      const received = receiver.get(event.id);
      return received === undefined ? [] : [received - event.server_created_at.getTime()];
    });
    const markerTimings = [...markerIds].flatMap(([id, sentAt]) => {
      const received = receiver.get(id);
      return received === undefined ? [] : [received - sentAt];
    });
    return { missing: recorded.length - timings.length, latencyMs: distribution(timings),
      markerEndToEndMs: distribution(markerTimings),
      atOrAbove500Ms: timings.filter(time => time >= 500).length,
      markersAtOrAbove500Ms: markerTimings.filter(time => time >= 500).length };
  });
  const resourcePeaks = Object.fromEntries(Object.keys(pids).map(name => [
    name, {
      cpuPercent: percentile(resources.map(sample => sample.systems[name].cpuPercent), 1),
      rssMiB: percentile(resources.map(sample => sample.systems[name].rssMiB), 1),
    },
  ]));
  const recordedAnswersExpected = count * questions.length;
  const report = {
    release, type: 'loopback simulation', client: 'Node.js HTTPS/WSS with sampled fixture frames',
    host: { platform: platform(), arch: arch(), logicalCpu: availableParallelism(), memoryGiB: +(totalmem() / 2 ** 30).toFixed(2) },
    count, activeAtStart, matches, correctSubmissions, durableCorrectSubmissions: submissionAudit.correct,
    correctDeadlines, sampleIntervalMs: interval, biometricWindowMs,
    queue: { accepted: acceptedJobs.size, completeCandidates: candidateCoverage.complete, statuses: queue },
    requiredEvidence: { expected: requiredEvidence.size, stored: storedEvidence,
      alertToPersistenceMs: distribution(snapshotRows.map(row => row.persist_ms)) },
    durationSeconds: +((performance.now() - samplingSince) / 1000).toFixed(2),
    http: Object.fromEntries([...totals].map(([name, { ok, failed, failures, times }]) =>
      [name, { ok, failed, failures, latencyMs: distribution(times) }])),
    answers: { expected: recordedAnswersExpected, persisted: persisted.count, correct: persisted.correct, missing: recordedAnswersExpected - persisted.count },
    events: { expectedMarkers: count * 3, markersAcknowledged: markerIds.size,
      markersPersisted: [...markerIds.keys()].filter(id => committed.has(id)).length,
      recorded: recorded.length, observed, observationCoverage, deliveries },
    dbProbe: { latencyMs: distribution(dbProbeMs), failures: dbProbeFailures },
    networkBytes: Object.fromEntries(Object.entries(proxyBytes).map(([key, bytes]) =>
      [key, bytes - baselineBytes[key as keyof typeof baselineBytes]])),
    resourceSamples: resources.length, resourcePeaks,
  };
  const critical = count === activeAtStart && count === correctSubmissions &&
    count === submissionAudit.correct && persisted.correct === recordedAnswersExpected &&
    (!optimized || count === correctDeadlines);
  const monitoring = markerIds.size === count * 3 && report.events.markersPersisted === count * 3 &&
    deliveries.every(client => !client.missing && (optimized
      ? (client.latencyMs.p95 ?? Infinity) < 500 && (client.markerEndToEndMs.p95 ?? Infinity) < 500
      : !client.atOrAbove500Ms && !client.markersAtOrAbove500Ms));
  const evidence = requiredEvidence.size === storedEvidence;
  const full = critical && monitoring && evidence && matches === count &&
    Object.values(observationCoverage).every(value => value === count) &&
    (!optimized || (queue.length === 1 && queue[0].status === 'done' && queue[0].count === count * 5 && candidateCoverage.complete === count)) &&
    !dbProbeFailures && [...totals.entries()].every(([key, value]) => key.endsWith('Retry') || !value.failed);
  const output = join(runDir!, `${optimized ? 'optimized' : scale ? 'scale' : 'simulation'}-${count}.json`);
  const result = { ...report, acceptance: { critical, monitoring, evidence, full } };
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (!full) process.exitCode = 1;
}

async function main() {
  try {
    await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
    await simulate(`https://127.0.0.1:${(proxy.address() as AddressInfo).port}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Simulation could not run.');
    process.exitCode = 1;
  } finally {
    for (const socket of wsClients) socket.terminate();
    clientAgent.destroy();
    proxyAgent.destroy();
    proctorProxyAgent.destroy();
    proctorClientAgent.destroy();
    proxy.closeAllConnections();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
    await closeDatabasePool();
  }
}

void main();
