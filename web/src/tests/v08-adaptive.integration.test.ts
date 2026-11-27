import { beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as answerHandler } from '@/app/api/student/attempts/[attemptId]/adaptive-answer/route';
import { POST as startHandler } from '@/app/api/student/exams/[examId]/start/route';
import { GET as analyticsHandler } from '@/app/api/teacher/exams/[examId]/analytics/route';
import { PUT as settingsHandler } from '@/app/api/teacher/exams/[examId]/adaptive/route';
import { createSession } from '@/lib/auth';
import { commitAdaptiveAnswer } from '@/lib/adaptive-service';
import { DEFAULT_SELECTION_WINDOW, estimateAbility, itemInformation, probabilityCorrect, selectItem } from '@/lib/adaptive-engine';
import { internalConsistency } from '@/lib/adaptive-reporting';
import { addQuestion, createExam, exportExamResultsCsv, getAttemptResult, getAttemptState, publishExam, saveStudentAnswer, startOrResumeAttempt, submitExamAttempt } from '@/lib/cbt-service';
import { getDatabasePool } from '@/lib/db';
import {
  INSTITUTION_A_ID, INSTITUTION_B_ID, seedDatabase,
  USER_STUDENT_A_ID, USER_STUDENT_A2_ID, USER_STUDENT_B_ID, USER_TEACHER_A_ID, USER_TEACHER_B_ID,
} from '@/lib/db-schema';
import { addBankQuestion, createQuestionBank } from '@/lib/question-bank-service';

const target = 'http://localhost:3000/api';

function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function request(token: string, method: string, body?: unknown) {
  return new NextRequest(target, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('v0.8 psychometrics', () => {
  it('uses reference probabilities and information and estimates finite extreme responses', () => {
    const item = { id: 'center', a: 1, b: 0, c: 0 };
    const guessing = { ...item, c: 0.25 };
    expect(probabilityCorrect(guessing, 0)).toBeCloseTo(0.625, 10);
    expect(itemInformation(item, 0)).toBeCloseTo(0.25, 10);

    // A symmetric standard-normal prior and centered 2PL item give symmetric posteriors.
    const correct = estimateAbility([{ item, correct: true }]);
    const incorrect = estimateAbility([{ item, correct: false }]);
    expect(correct.theta).toBeCloseTo(0.41324, 4);
    expect(correct.theta).toBeCloseTo(-incorrect.theta, 10);
    expect(correct.standardError).toBeCloseTo(incorrect.standardError, 10);
    for (const extreme of [true, false]) {
      const result = estimateAbility(Array.from({ length: 100 }, () => ({ item: guessing, correct: extreme })));
      expect(Number.isFinite(result.theta) && Number.isFinite(result.standardError)).toBe(true);
    }
    const hard = { ...item, id: 'hard', b: 2 };
    expect(selectItem([hard, item], new Set(), 0)).toEqual(item);
    expect(selectItem([hard, item], new Set(['center']), 0)).toEqual(hard);
    expect(selectItem([hard, item], new Set(), 0, { window: 2, draw: () => 1 })).toEqual(hard);
    expect(selectItem([hard, item], new Set(['hard']), 0, { window: 2, draw: () => 1 })).toEqual(item);
    expect(internalConsistency(2, [0.5, 0.5], [0, 0, 2, 2])).toBeCloseTo(1);
    expect(internalConsistency(2, [0.5, 0.5], [1, 1, 1, 1])).toBeNull();
  });

  it.each([1, DEFAULT_SELECTION_WINDOW])('validates a selection window of %i on the same synthetic bank', (window) => {
    const items = Array.from({ length: 101 }, (_, index) => ({
      id: String(index), a: 1.15 + (index % 5) / 5, b: (index - 50) / 10, c: 0.2,
    }));
    const random = seededRandom(8);
    const selectionRandom = seededRandom(42);
    const selection = { window, draw: (count: number) => Math.floor(selectionRandom() * count) };
    const exposures = new Map<string, number>();
    const openings = new Map<string, number>();
    const groups = [-2, -1, 0, 1, 2].map(theta => {
      const estimates = Array.from({ length: 100 }, () => {
        const outcomes = new Map(items.map(item => [item.id, random() < probabilityCorrect(item, theta)]));
        const used = new Set<string>();
        const responses: { item: typeof items[number]; correct: boolean }[] = [];
        let estimate = { theta: 0, standardError: 1 };
        while (responses.length < 25 && (responses.length < 8 || estimate.standardError > 0.45)) {
          const item = selectItem(items, used, estimate.theta, selection)!;
          if (!used.size) openings.set(item.id, (openings.get(item.id) ?? 0) + 1);
          used.add(item.id);
          exposures.set(item.id, (exposures.get(item.id) ?? 0) + 1);
          responses.push({ item, correct: outcomes.get(item.id)! });
          estimate = estimateAbility(responses);
        }
        return { theta: estimate.theta, length: responses.length };
      });
      const mean = estimates.reduce((sum, estimate) => sum + estimate.theta, 0) / estimates.length;
      const rmse = Math.sqrt(estimates.reduce((sum, estimate) => sum + (estimate.theta - theta) ** 2, 0) / estimates.length);
      expect(rmse).toBeLessThan(0.75);
      expect(Math.abs(mean - theta)).toBeLessThan(0.55);
      expect(estimates.every(estimate => estimate.length >= 8 && estimate.length <= 25)).toBe(true);
      return { trueAbility: theta, mean: +mean.toFixed(3), rmse: +rmse.toFixed(3),
        meanLength: +(estimates.reduce((sum, estimate) => sum + estimate.length, 0) / estimates.length).toFixed(2) };
    });
    expect(groups.map(group => group.mean)).toEqual(groups.map(group => group.mean).sort((a, b) => a - b));
    const maximumExposure = Math.max(...exposures.values()) / 500;
    const maximumOpeningExposure = Math.max(...openings.values()) / 500;
    if (window === 1) {
      expect(maximumOpeningExposure).toBe(1);
    } else {
      expect(maximumOpeningExposure).toBeLessThanOrEqual(0.2);
      expect(maximumExposure).toBeLessThanOrEqual(0.8);
    }
    console.info('v0.8 synthetic CAT', JSON.stringify({ window, groups, maximumExposure, maximumOpeningExposure }));
  });
});

describe('v0.8 adaptive exam lifecycle', () => {
  const db = getDatabasePool();
  let teacher: string;
  let otherTeacher: string;
  let firstCandidate: string;
  let otherCandidate: string;
  let questions: Awaited<ReturnType<typeof addBankQuestion>>[];
  let foreign: Awaited<ReturnType<typeof addBankQuestion>>;

  beforeAll(async () => {
    await seedDatabase(db);
    [teacher, otherTeacher, firstCandidate, otherCandidate] = await Promise.all([
      USER_TEACHER_A_ID, USER_TEACHER_B_ID, USER_STUDENT_A_ID, USER_STUDENT_B_ID,
    ].map(id => createSession(id, db)));
    const format = (text: string) => ({ text, options: [
      { label: 'A' as const, text: 'Correct answer', isCorrect: true },
      { label: 'B' as const, text: 'Distractor', isCorrect: false },
    ] });
    const bank = await createQuestionBank(INSTITUTION_A_ID, USER_TEACHER_A_ID, { title: 'Calibrated bank', subject: 'Math' });
    const other = await createQuestionBank(INSTITUTION_B_ID, USER_TEACHER_B_ID, { title: 'Other bank', subject: 'Math' });
    questions = await Promise.all(['First item', 'Second item', 'Third item'].map(text =>
      addBankQuestion(INSTITUTION_A_ID, bank.id, format(text)),
    ));
    foreign = await addBankQuestion(INSTITUTION_B_ID, other.id, format('Foreign item'));
  });

  async function draft(totalMarks = 1) {
    return createExam(INSTITUTION_A_ID, USER_TEACHER_A_ID, {
      title: 'Adaptive assessment', instructions: 'Confirm each answer.', durationMinutes: 30,
      totalMarks, negativeMarking: 0,
      startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
  }

  function settings(targetError = 0.1, maxItems = 2, selectionWindow = 1) {
    return { scale: 'Math pilot', minItems: 1, maxItems, targetError, selectionWindow,
      items: questions.map((item, index) => ({ id: item.id, a: 1, b: index * 2, c: 0 })),
    };
  }

  it('publishes a snapshot, resumes one assigned item, serializes retries, and reports outcomes', async () => {
    const exam = await draft();
    const examContext = { params: Promise.resolve({ examId: exam.id }) };
    const invalid = settings();
    invalid.items[1].id = foreign.id;
    expect((await settingsHandler(request(teacher, 'PUT', invalid), examContext)).status).toBe(400);
    expect((await settingsHandler(request(teacher, 'PUT', settings(0.1, 2, 0)), examContext)).status).toBe(400);
    expect((await settingsHandler(request(teacher, 'PUT', settings()), examContext)).status).toBe(200);
    await publishExam(exam.id, INSTITUTION_A_ID);
    expect((await settingsHandler(request(teacher, 'PUT', null), examContext)).status).toBe(404);

    await db.query('UPDATE bank_questions SET text = $2 WHERE id = $1', [questions[0].id, 'Edited after publication']);
    const starts = await Promise.all([1, 2].map(() => startHandler(request(firstCandidate, 'POST'), examContext)));
    expect(starts.map(response => response.status)).toEqual([200, 200]);
    const [{ attempt }, { attempt: duplicate }] = await Promise.all(starts.map(response => response.json()));
    expect(duplicate.id).toBe(attempt.id);
    expect(duplicate.questions).toEqual(attempt.questions);
    expect(attempt.questions).toHaveLength(1);
    const [current] = attempt.questions;
    expect(current.id).toBe(questions[0].id);
    expect(current.text).toBe('First item');
    expect(Object.keys(current.options[0]).sort()).toEqual(['id', 'label', 'text']);

    const attemptContext = { params: Promise.resolve({ attemptId: attempt.id }) };
    const body = { questionId: current.id, selectedOptionId: current.options[0].id };
    expect((await answerHandler(request(otherCandidate, 'POST', body), attemptContext)).status).toBe(404);
    expect((await answerHandler(request(firstCandidate, 'POST', {
      questionId: questions[1].id, selectedOptionId: questions[1].options[0].id,
    }), attemptContext)).status).toBe(409);
    await expect(saveStudentAnswer(attempt.id, INSTITUTION_A_ID, USER_STUDENT_A_ID, body)).rejects.toThrow('Attempt not found');

    const replies = await Promise.all([1, 2].map(() => answerHandler(request(firstCandidate, 'POST', body), attemptContext)));
    expect(replies.map(response => response.status)).toEqual([200, 200]);
    const resumed = await getAttemptState(attempt.id, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    expect(resumed.adaptive?.answered).toBe(1);
    expect(resumed.questions).toHaveLength(1);
    expect(resumed.questions[0].position).toBe(2);

    const next = resumed.questions[0];
    const final = await answerHandler(request(firstCandidate, 'POST', {
      questionId: next.id, selectedOptionId: next.options[1].id,
    }), attemptContext);
    expect((await final.json()).attempt.status).toBe('SUBMITTED');
    const result = await getAttemptResult(attempt.id, INSTITUTION_A_ID, USER_STUDENT_A_ID);
    expect(result).toMatchObject({ score: null, percentage: null, correctCount: 1, incorrectCount: 1,
      adaptive: { scale: 'Math pilot', stopReason: 'maximum' } });
    expect(await submitExamAttempt(attempt.id, INSTITUTION_A_ID, USER_STUDENT_A_ID)).toEqual(result);

    const report = await analyticsHandler(request(teacher, 'GET'), examContext);
    const { analytics } = await report.json();
    expect(analytics).toMatchObject({ mode: 'ADAPTIVE', selectionWindow: 1, peakExposure: 1, peakOpeningExposure: 1 });
    expect(analytics.items.find((item: { id: string }) => item.id === current.id)).toMatchObject({ exposed: 1, opened: 1, exposureRate: 1, openingRate: 1, correct: 1 });
    expect(analytics.items.find((item: { id: string }) => item.id === questions[2].id)).toMatchObject({ notPresented: 1, unanswered: 0 });
    expect((await analyticsHandler(request(otherTeacher, 'GET'), examContext)).status).toBe(404);
    expect(await exportExamResultsCsv(exam.id, INSTITUTION_A_ID)).toContain('Posterior Standard Deviation');
  });

  it('stops on precision and expires an unanswered adaptive attempt', async () => {
    const exam = await draft();
    const examContext = { params: Promise.resolve({ examId: exam.id }) };
    expect((await settingsHandler(request(teacher, 'PUT', settings(0.99, 3)), examContext)).status).toBe(200);
    await publishExam(exam.id, INSTITUTION_A_ID);
    const start = await startHandler(request(firstCandidate, 'POST'), examContext);
    const { attempt } = await start.json();
    const question = attempt.questions[0];
    const attemptContext = { params: Promise.resolve({ attemptId: attempt.id }) };
    const answer = await answerHandler(request(firstCandidate, 'POST', {
      questionId: question.id, selectedOptionId: question.options[0].id,
    }), attemptContext);
    expect((await answer.json()).attempt.status).toBe('SUBMITTED');
    expect((await getAttemptResult(attempt.id, INSTITUTION_A_ID, USER_STUDENT_A_ID)).adaptive?.stopReason).toBe('precision');

    const second = await startOrResumeAttempt(exam.id, INSTITUTION_A_ID, USER_STUDENT_A2_ID);
    await db.query("UPDATE exam_attempts SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1", [second.id]);
    expect((await getAttemptState(second.id, INSTITUTION_A_ID, USER_STUDENT_A2_ID)).questions).toHaveLength(0);
    expect(await getAttemptResult(second.id, INSTITUTION_A_ID, USER_STUDENT_A2_ID)).toMatchObject({
      unansweredCount: 1, adaptive: { stopReason: 'expiry', estimate: null },
    });
  });

  it('handles a 100-attempt burst and serializes a response racing with submission', async () => {
    const exam = await draft();
    const examContext = { params: Promise.resolve({ examId: exam.id }) };
    expect((await settingsHandler(request(teacher, 'PUT', settings(0.1, 2, DEFAULT_SELECTION_WINDOW)), examContext)).status).toBe(200);
    await publishExam(exam.id, INSTITUTION_A_ID);
    const { rows: students } = await db.query<{ id: string }>(
      `INSERT INTO users (institution_id, email, name, role, password_hash)
       SELECT $1, 'adaptive-' || gen_random_uuid() || '@test.invalid', 'Adaptive load candidate', 'STUDENT', 'test-only'
       FROM generate_series(1, 100) RETURNING id`, [INSTITUTION_A_ID],
    );
    const attempts = await Promise.all(students.map(student => startOrResumeAttempt(exam.id, INSTITUTION_A_ID, student.id)));
    const report = await analyticsHandler(request(teacher, 'GET'), examContext);
    const { analytics } = await report.json();
    expect(analytics.selectionWindow).toBe(DEFAULT_SELECTION_WINDOW);
    expect(analytics.items.reduce((sum: number, item: { opened: number }) => sum + item.opened, 0)).toBe(100);
    const elapsed = await Promise.all(attempts.map(async (attempt, index) => {
      const start = performance.now();
      const item = attempt.questions[0];
      await commitAdaptiveAnswer(attempt.id, INSTITUTION_A_ID, students[index].id, {
        questionId: item.id, selectedOptionId: item.options[0].id,
      });
      return performance.now() - start;
    }));
    elapsed.sort((a, b) => a - b);
    const fixed = await draft();
    await addQuestion(fixed.id, INSTITUTION_A_ID, {
      text: 'Fixed baseline', marks: 1,
      options: [
        { label: 'A', text: 'Correct', isCorrect: true },
        { label: 'B', text: 'Incorrect', isCorrect: false },
        { label: 'C', text: 'Another distractor', isCorrect: false },
        { label: 'D', text: 'Final distractor', isCorrect: false },
      ],
    });
    await publishExam(fixed.id, INSTITUTION_A_ID);
    const fixedAttempts = await Promise.all(students.map(student => startOrResumeAttempt(fixed.id, INSTITUTION_A_ID, student.id)));
    const fixedElapsed = await Promise.all(fixedAttempts.map(async (attempt, index) => {
      const start = performance.now();
      const item = attempt.questions[0];
      await saveStudentAnswer(attempt.id, INSTITUTION_A_ID, students[index].id, {
        questionId: item.id, selectedOptionId: item.options[0].id,
      });
      return performance.now() - start;
    }));
    fixedElapsed.sort((a, b) => a - b);
    console.info('v0.8 100-response burst', JSON.stringify({
      adaptiveP95Ms: Math.round(elapsed[94]), fixedP95Ms: Math.round(fixedElapsed[94]),
    }));

    const attempt = await getAttemptState(attempts[0].id, INSTITUTION_A_ID, students[0].id);
    const item = attempt.questions[0];
    const [answer, submission] = await Promise.allSettled([
      commitAdaptiveAnswer(attempt.id, INSTITUTION_A_ID, students[0].id, {
        questionId: item.id, selectedOptionId: item.options[0].id,
      }),
      submitExamAttempt(attempt.id, INSTITUTION_A_ID, students[0].id),
    ]);
    expect(submission.status).toBe('fulfilled');
    const final = await getAttemptResult(attempt.id, INSTITUTION_A_ID, students[0].id);
    expect(final.correctCount).toBe(answer.status === 'fulfilled' ? 2 : 1);
    expect(final.unansweredCount).toBe(answer.status === 'fulfilled' ? 0 : 1);

    const { rows: [counts] } = await db.query(
      `SELECT sum(jsonb_array_length(adaptive_state->'responses'))::integer AS answers
       FROM exam_attempts WHERE exam_id = $1`, [exam.id],
    );
    expect(counts.answers).toBe(answer.status === 'fulfilled' ? 101 : 100);
  });
});
