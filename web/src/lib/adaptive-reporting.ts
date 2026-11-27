import type { Pool } from 'pg';
import type { AdaptivePool, AdaptiveState } from './adaptive-service';
import type { OptionLabel } from './exam-types';

interface AttemptRow {
  id: string;
  name: string;
  email: string;
  department: string;
  batch: string;
  status: string;
  submitted_at: Date | null;
  adaptive_state: AdaptiveState;
  is_disqualified: boolean;
}

async function getAdaptiveAnalytics(db: Pool, examId: string, institutionId: string, pool: AdaptivePool) {
  const { rows } = await db.query<AttemptRow>(
    `SELECT a.id, u.name, u.email, COALESCE(u.department, 'Unassigned') AS department,
       COALESCE(u.batch, 'Unassigned') AS batch, a.status, a.submitted_at, a.adaptive_state, a.is_disqualified
     FROM exam_attempts a JOIN users u ON u.id = a.student_id AND u.institution_id = a.institution_id
     WHERE a.exam_id = $1 AND a.institution_id = $2 AND a.adaptive_state IS NOT NULL
     ORDER BY u.name, a.id`, [examId, institutionId],
  );
  const items = new Map(pool.items.map(item => [item.id, {
    id: item.id, text: item.text, a: item.a, b: item.b, c: item.c, exposed: 0, opened: 0, correct: 0, answered: 0,
    options: new Map(item.options.map(option => [option.id, option.label])),
    key: item.key,
    optionCounts: { A: 0, B: 0, C: 0, D: 0 } as Record<OptionLabel, number>,
  }]));

  for (const row of rows) {
    const { current, responses } = row.adaptive_state;
    if (current) items.get(current)!.exposed++;
    const opening = responses[0]?.itemId ?? current;
    if (opening) items.get(opening)!.opened++;
    for (const response of responses) {
      const item = items.get(response.itemId)!;
      item.exposed++;
      item.answered++;
      if (response.correct) item.correct++;
      item.optionCounts[item.options.get(response.optionId)!]++;
    }
  }

  const candidates = rows.map(row => ({
    attemptId: row.id, name: row.name, email: row.email, department: row.department, batch: row.batch,
    status: row.is_disqualified ? 'DISQUALIFIED' : row.status,
    submittedAt: row.submitted_at?.toISOString() ?? null,
    answered: row.adaptive_state.responses.length,
    estimate: row.status === 'SUBMITTED' && !row.is_disqualified ? row.adaptive_state.estimate : null,
    stopReason: row.adaptive_state.stopReason,
  }));
  const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

  function summarizeCohorts(field: 'department' | 'batch') {
    const groups = new Map<string, typeof candidates>();
    for (const candidate of candidates) {
      const group = groups.get(candidate[field]) ?? [];
      group.push(candidate);
      groups.set(candidate[field], group);
    }
    return [...groups.entries()].map(([name, group]) => {
      const estimates = group.flatMap(candidate => candidate.estimate ? [candidate.estimate] : []);
      return {
        name, started: group.length, submitted: group.filter(candidate => candidate.status === 'SUBMITTED').length,
        estimated: estimates.length, meanAbility: mean(estimates.map(estimate => estimate.theta)),
        meanStandardError: mean(estimates.map(estimate => estimate.standardError)),
      };
    });
  }

  const rate = (count: number) => rows.length ? count / rows.length : null;
  const exposure = [...items.values()];

  return {
    scale: pool.scale,
    selectionWindow: pool.selectionWindow ?? 1,
    peakExposure: rate(Math.max(0, ...exposure.map(item => item.exposed))),
    peakOpeningExposure: rate(Math.max(0, ...exposure.map(item => item.opened))),
    totalAttempts: rows.length,
    submitted: candidates.filter(candidate => candidate.status === 'SUBMITTED').length,
    byDepartment: summarizeCohorts('department'),
    byBatch: summarizeCohorts('batch'),
    candidates,
    items: exposure.map(({ options, key, ...item }) => ({
      ...item,
      exposureRate: rate(item.exposed),
      openingRate: rate(item.opened),
      notPresented: rows.length - item.exposed,
      unanswered: item.exposed - item.answered,
      proportionCorrect: item.answered ? item.correct / item.answered : null,
      unusedDistractors: item.answered
        ? [...options.entries()].filter(([id, label]) => id !== key && item.optionCounts[label] === 0).map(([, label]) => label)
        : [],
    })),
  };
}

export type AdaptiveAnalytics = Awaited<ReturnType<typeof getAdaptiveAnalytics>>;

export function adaptiveResultsCsv(report: AdaptiveAnalytics, filters?: { department?: string; batch?: string }): string {
  const header = ['Student Name', 'Email', 'Department', 'Batch', 'Status', 'Submitted At',
    'Calibration Scale', 'Ability', 'Posterior Standard Deviation', 'Answered', 'Stop Reason'];
  const rows = report.candidates.filter(candidate =>
    (!filters?.department || candidate.department === filters.department) &&
    (!filters?.batch || candidate.batch === filters.batch),
  ).map(candidate => [
    candidate.name, candidate.email, candidate.department, candidate.batch,
    candidate.status, candidate.submittedAt, report.scale, candidate.estimate?.theta,
    candidate.estimate?.standardError, candidate.answered, candidate.stopReason,
  ]);
  return [header, ...rows].map(row => row.map(value => {
    if (value == null) return '';
    if (typeof value === 'number') return String(value);
    const safe = /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(',')).join('\n');
}

export function internalConsistency(itemCount: number, proportions: number[], correctTotals: number[]): number | null {
  if (itemCount < 2 || correctTotals.length < 3) return null;
  const mean = correctTotals.reduce((sum, value) => sum + value, 0) / correctTotals.length;
  const variance = correctTotals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / correctTotals.length;
  if (variance === 0) return null;
  const itemVariance = proportions.reduce((sum, p) => sum + p * (1 - p), 0);
  return itemCount / (itemCount - 1) * (1 - itemVariance / variance);
}

export async function getAdaptiveExamReport(db: Pool, examId: string, institutionId: string) {
  const { rows: [exam] } = await db.query<{ title: string; adaptive_pool: AdaptivePool | null }>(
    'SELECT title, adaptive_pool FROM exams WHERE id = $1 AND institution_id = $2',
    [examId, institutionId],
  );
  if (!exam?.adaptive_pool) return null;
  return { examTitle: exam.title, ...await getAdaptiveAnalytics(db, examId, institutionId, exam.adaptive_pool) };
}
