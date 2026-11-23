import { createServer, type IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { attachProctorSocket } from '../../proctor-socket.mjs';
import { GET as history, HEAD as authorize } from '@/app/api/teacher/exams/[examId]/proctor/events/route';
import { createSession } from '@/lib/auth';
import { addQuestion, createExam, publishExam, startOrResumeAttempt } from '@/lib/cbt-service';
import { INSTITUTION_A_ID, USER_STUDENT_A_ID, USER_TEACHER_A_ID, USER_TEACHER_B_ID, seedDatabase } from '@/lib/db-schema';
import { createProctoringEvent } from '@/lib/proctoring-service';

const WebSocket = createRequire(import.meta.url)('ws');

it('streams committed event summaries to authorized invigilators and exposes missed events in history', async () => {
  await seedDatabase();
  const exam = await createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
    title: 'Live stream integration exam',
    instructions: 'Integration test for proctoring event delivery.',
    durationMinutes: 30, totalMarks: 1, negativeMarking: 0,
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  await addQuestion(exam.id, INSTITUTION_A_ID, {
    text: 'Choose the first option.', marks: 1,
    options: [
      { label: 'A', text: 'One', isCorrect: true },
      { label: 'B', text: 'Two', isCorrect: false },
      { label: 'C', text: 'Three', isCorrect: false },
      { label: 'D', text: 'Four', isCorrect: false },
    ],
  });
  await publishExam(exam.id, INSTITUTION_A_ID);
  const attempt = await startOrResumeAttempt(exam.id, INSTITUTION_A_ID, USER_STUDENT_A_ID);

  const props = { params: Promise.resolve({ examId: exam.id }) };
  const [teacher, otherTeacher, student] = await Promise.all(
    [USER_TEACHER_A_ID, USER_TEACHER_B_ID, USER_STUDENT_A_ID].map(id => createSession(id))
  );
  const header = (token: string) => ({ cookie: `di_session=${token}` });
  const server = createServer(async (req, res) => {
    try {
      const request = new NextRequest(`http://localhost${req.url}`, {
        method: 'HEAD', headers: { cookie: req.headers.cookie || '' },
      });
      const result = await authorize(request, props);
      res.writeHead(result.status, Object.fromEntries(result.headers));
    } catch {
      res.statusCode = 500;
    }
    res.end();
  });
  const stop = attachProctorSocket(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const url = `http://${host}/api/teacher/exams/${exam.id}/proctor/events`;

  function upgrade(token?: string, origin = `http://${host}`, onEvent?: (message: object) => void) {
    return new Promise<{ sendAndWaitForClose: (message: string) => Promise<number> }>((resolve, reject) => {
      const socket = new WebSocket(`ws://${host}/live-proctor/${exam.id}`, {
        headers: { ...(token ? header(token) : {}), Origin: origin }, handshakeTimeout: 1500,
      });
      socket.once('open', () => resolve({
        sendAndWaitForClose: message => new Promise<number>(resolveClose => {
          socket.once('close', resolveClose);
          socket.send(message);
        }),
      }));
      socket.on('message', (data: Buffer) => onEvent?.(JSON.parse(data.toString())));
      socket.once('unexpected-response', (_request: unknown, response: IncomingMessage) => {
        response.resume();
        reject(new Error(String(response.statusCode)));
        socket.terminate();
      });
      socket.on('error', reject);
    });
  }

  const sendEvent = () => createProctoringEvent({
    attemptId: attempt.id, eventType: 'CAMERA_LOST', durationMs: 2000,
    idempotencyKey: randomUUID(), metadata: { source: 'fixture' },
  }, { institutionId: INSTITUTION_A_ID, userId: USER_STUDENT_A_ID, role: 'STUDENT' });

  try {
    expect((await authorize(new NextRequest(url, { headers: header(student) }), props)).status).toBe(403);
    expect((await history(new NextRequest(url, { headers: header(otherTeacher) }), props)).status).toBe(404);
    await expect(upgrade(teacher, 'https://other-origin.invalid')).rejects.toThrow('403');

    const received = vi.fn();
    const client = await vi.waitFor(() => upgrade(teacher, undefined, received), { timeout: 4000 });
    await expect(upgrade()).rejects.toThrow('401');
    await expect(upgrade(student)).rejects.toThrow('403');
    await expect(upgrade(otherTeacher)).rejects.toThrow('404');
    const saved = await sendEvent();
    await vi.waitFor(() => expect(received).toHaveBeenCalledWith({
      type: 'event', event: {
        id: saved.event?.id, attemptId: attempt.id, eventType: 'CAMERA_LOST',
        severity: 'HIGH', durationMs: 2000, serverCreatedAt: expect.any(String), recovered: false, evidenceId: null,
      },
    }));
    const closed = client.sendAndWaitForClose(JSON.stringify({ type: 'event' }));
    await expect(closed).resolves.toBe(1008);

    const missed = await sendEvent();
    const replay = await history(new NextRequest(url, { headers: header(teacher) }), props);
    expect((await replay.json()).events).toEqual([
      expect.objectContaining({ id: missed.event?.id }),
      expect.objectContaining({ id: saved.event?.id }),
    ]);
  } finally {
    stop();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 15000);
