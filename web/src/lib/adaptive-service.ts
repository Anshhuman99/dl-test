import { randomInt } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getDatabasePool } from './db';
import { ServiceError } from './service-error';
import { isValidUuid } from './validation';
import { DEFAULT_SELECTION_WINDOW, estimateAbility, MAX_SELECTION_WINDOW, selectItem } from './adaptive-engine';
import type { AbilityEstimate, AdaptiveSettings, ItemCalibration } from './adaptive-engine';
import type { StudentCbtOption, StudentCbtQuestion } from './exam-types';

type StopReason = 'precision' | 'maximum' | 'expiry' | 'submitted';
type AdaptiveItem = ItemCalibration & {
  text: string;
  subject: string | null;
  topic: string | null;
  options: StudentCbtOption[];
  key: string;
};

export interface AdaptivePool extends Omit<AdaptiveSettings, 'items'> {
  version: 1;
  items: AdaptiveItem[];
}

export interface AdaptiveState {
  current: string | null;
  responses: { itemId: string; optionId: string; correct: boolean }[];
  estimate: AbilityEstimate | null;
  stopReason: StopReason | null;
}

export interface AdaptiveResult {
  scale: string;
  estimate: AbilityEstimate | null;
  stopReason: StopReason | null;
}

function validateAdaptiveSettings(input: unknown): AdaptiveSettings | null {
  if (input === null) return null;
  const value = input as Partial<AdaptiveSettings> | undefined;
  if (!value || typeof value.scale !== 'string' || !value.scale.trim() || value.scale.length > 100 ||
      !Number.isInteger(value.minItems) || !Number.isInteger(value.maxItems) ||
      !value.minItems || value.minItems < 1 || !value.maxItems || value.maxItems < value.minItems ||
      value.maxItems > 100 || typeof value.targetError !== 'number' ||
      !(value.targetError > 0 && value.targetError < 1) ||
      !Array.isArray(value.items) || value.items.length < value.maxItems || value.items.length > 1000) {
    throw new ServiceError('Enter a scale, valid minimum and maximum item counts, a precision target between 0 and 1, and enough calibrated items.');
  }
  const window = value.selectionWindow === undefined ? DEFAULT_SELECTION_WINDOW : value.selectionWindow;
  if (!Number.isInteger(window) || window < 1 || window > MAX_SELECTION_WINDOW) {
    throw new ServiceError(`Selection window must be a whole number from 1 to ${MAX_SELECTION_WINDOW}.`);
  }
  const ids = new Set<string>();
  const items = value.items.map(item => {
    if (!item || !isValidUuid(item.id) || typeof item.a !== 'number' || !(item.a > 0 && item.a <= 10) ||
        typeof item.b !== 'number' || !Number.isFinite(item.b) || Math.abs(item.b) > 8 ||
        typeof item.c !== 'number' || !(item.c >= 0 && item.c < 1)) {
      throw new ServiceError('Each calibration must have a question UUID, discrimination in (0, 10], difficulty in [-8, 8], and guessing in [0, 1).');
    }
    const id = item.id.toLowerCase();
    if (ids.has(id)) throw new ServiceError('Each calibrated question must appear only once.');
    ids.add(id);
    return { id, a: item.a, b: item.b, c: item.c };
  });
  return { scale: value.scale.trim(), minItems: value.minItems, maxItems: value.maxItems, targetError: value.targetError, selectionWindow: window, items };
}

export async function buildAdaptivePool(settings: AdaptiveSettings, institutionId: string, db: ReturnType<typeof getDatabasePool>): Promise<AdaptivePool> {
  const { rows } = await db.query<{
    id: string; text: string; subject: string | null; topic: string | null;
    options: (StudentCbtOption & { correct: boolean })[];
  }>(
    `SELECT q.id, q.text, b.subject, q.topic,
       jsonb_agg(jsonb_build_object('id', o.id, 'label', o.label, 'text', o.text, 'correct', o.is_correct)
         ORDER BY o.label) AS options
     FROM bank_questions q
     JOIN question_banks b ON b.id = q.bank_id AND b.institution_id = q.institution_id
     JOIN bank_question_options o ON o.question_id = q.id AND o.institution_id = q.institution_id
     WHERE q.institution_id = $1 AND q.id = ANY($2::uuid[])
     GROUP BY q.id, b.subject`,
    [institutionId, settings.items.map(item => item.id)],
  );
  const byId = new Map(rows.map(row => [row.id, row]));
  const items = settings.items.map(calibration => {
    const question = byId.get(calibration.id);
    const keys = question?.options.filter(option => option.correct);
    if (!question || question.options.length < 2 || keys?.length !== 1) {
      throw new ServiceError('Every calibrated item must be an accessible bank question with at least two options and exactly one answer key.');
    }
    const { text, subject, topic, options } = question;
    return {
      ...calibration, text, subject, topic,
      options: options.map(({ id, label, text }) => ({ id, label, text })),
      key: keys[0].id,
    };
  });
  return { ...settings, selectionWindow: settings.selectionWindow ?? DEFAULT_SELECTION_WINDOW, version: 1, items };
}

export async function saveAdaptiveSettings(examId: string, institutionId: string, input: unknown) {
  const settings = validateAdaptiveSettings(input);
  const db = getDatabasePool();
  if (settings) await buildAdaptivePool(settings, institutionId, db);
  const { rowCount } = await db.query(
    `UPDATE exams SET adaptive_settings = $3, updated_at = NOW()
     WHERE id = $1 AND institution_id = $2 AND status = 'DRAFT'`,
    [examId, institutionId, settings],
  );
  if (!rowCount) throw new ServiceError('Draft exam not found.', 404);
}

function chooseAdaptiveItem(pool: AdaptivePool, state: AdaptiveState): string {
  const used = new Set(state.responses.map(response => response.itemId));
  return selectItem(pool.items, used, state.estimate?.theta ?? 0, {
    window: pool.selectionWindow ?? 1,
    draw: randomInt,
  })!.id;
}

export function beginAdaptiveAttempt(pool: AdaptivePool): AdaptiveState {
  const state: AdaptiveState = { current: null, responses: [], estimate: null, stopReason: null };
  return { ...state, current: chooseAdaptiveItem(pool, state) };
}

export function currentAdaptiveQuestion(pool: AdaptivePool, state: AdaptiveState): StudentCbtQuestion[] {
  const item = pool.items.find(item => item.id === state.current);
  if (!item) return [];
  return [{
    id: item.id, position: state.responses.length + 1, text: item.text, subject: item.subject,
    topic: item.topic, options: item.options, marks: 0,
  }];
}

export async function finalizeAdaptiveAttempt(client: PoolClient, attemptId: string, state: AdaptiveState, reason: StopReason) {
  const correct = state.responses.filter(response => response.correct).length;
  const { rows: [row] } = await client.query(
    `UPDATE exam_attempts SET status = 'SUBMITTED', submitted_at = NOW(), updated_at = NOW(),
       adaptive_state = $2, correct_count = $3, incorrect_count = $4, unanswered_count = $5
     WHERE id = $1 RETURNING *`,
    [attemptId, { ...state, stopReason: reason }, correct, state.responses.length - correct, state.current ? 1 : 0],
  );
  return row;
}

export async function commitAdaptiveAnswer(attemptId: string, institutionId: string, studentId: string, input: unknown) {
  const { questionId, selectedOptionId } = (input ?? {}) as { questionId?: string; selectedOptionId?: string };
  if (!isValidUuid(questionId) || !isValidUuid(selectedOptionId)) throw new ServiceError('Select an option for the current item.');
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const { rows: [row] } = await client.query(
      `SELECT a.*, e.adaptive_pool FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
       WHERE a.id = $1 AND a.institution_id = $2 AND a.student_id = $3 FOR UPDATE OF a`,
      [attemptId, institutionId, studentId],
    );
    if (!row?.adaptive_state) throw new ServiceError('Adaptive attempt not found.', 404);
    const state: AdaptiveState = row.adaptive_state;
    const pool: AdaptivePool = row.adaptive_pool;
    if (row.is_disqualified) throw new ServiceError('Attempt has been disqualified by invigilator.', 403);
    const prior = state.responses.find(response => response.itemId === questionId);
    if (prior?.optionId !== selectedOptionId) {
      if (row.status !== 'IN_PROGRESS') throw new ServiceError('This attempt is closed.', 409);
      const { rows: [{ expired }] } = await client.query('SELECT $1::timestamptz <= clock_timestamp() AS expired', [row.expires_at]);
      if (expired) {
        await finalizeAdaptiveAttempt(client, attemptId, state, 'expiry');
      } else {
        const item = pool.items.find(item => item.id === state.current && item.id === questionId);
        if (!item || !item.options.some(option => option.id === selectedOptionId)) {
          throw new ServiceError('Select an option for the current item.', 409);
        }
        state.responses.push({ itemId: item.id, optionId: selectedOptionId, correct: item.key === selectedOptionId });
        const items = new Map(pool.items.map(item => [item.id, item]));
        state.estimate = estimateAbility(state.responses.map(response => ({
          item: items.get(response.itemId)!, correct: response.correct,
        })));
        state.current = null;
        const count = state.responses.length;
        if (count >= pool.minItems && state.estimate.standardError <= pool.targetError) {
          await finalizeAdaptiveAttempt(client, attemptId, state, 'precision');
        } else if (count >= pool.maxItems) {
          await finalizeAdaptiveAttempt(client, attemptId, state, 'maximum');
        } else {
          state.current = chooseAdaptiveItem(pool, state);
          await client.query('UPDATE exam_attempts SET adaptive_state = $2, updated_at = NOW() WHERE id = $1', [attemptId, state]);
        }
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
