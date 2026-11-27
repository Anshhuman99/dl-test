'use client';

import { LocalDateTime } from '../LocalDateTime';

import { useState } from 'react';
import Link from 'next/link';
import type { ExamInput, ExamSummary } from '@/lib/exam-types';
import {
  authoringRequest,
  buttonClass,
  errorMessage,
  ErrorNotice,
  primaryClass,
} from './AuthoringControls';
import { ExamConfigurationForm, emptyExam } from './ExamConfigurationForm';

export function ExamList({ initialExams }: { initialExams: ExamSummary[] }) {
  const [exams, setExams] = useState<ExamSummary[]>(initialExams);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async (input: ExamInput) => {
    setBusy(true);
    setError('');
    try {
      const res = await authoringRequest<{ exam: ExamSummary }>('', 'POST', input);
      setExams([res.exam, ...exams]);
      setCreating(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-neutral-100">Institutional Examinations</h2>
          <p className="text-sm text-neutral-400">
            Create, configure, author MCQ questions, and publish exams.
          </p>
        </div>
        {!creating && (
          <button
            type="button"
            className={primaryClass}
            onClick={() => setCreating(true)}
          >
            + Create New Exam
          </button>
        )}
      </div>

      <ErrorNotice message={error} />

      {creating && (
        <div className="rounded-xl border border-neutral-700 bg-neutral-900 p-6">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-lg font-semibold">New Examination Draft</h3>
            <button
              type="button"
              className={buttonClass}
              onClick={() => setCreating(false)}
            >
              Close
            </button>
          </div>
          <ExamConfigurationForm
            initial={emptyExam}
            busy={busy}
            creating
            onSave={handleCreate}
            onDirty={() => {}}
            onDiscard={() => setCreating(false)}
          />
        </div>
      )}

      {exams.length === 0 ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-8 text-center text-neutral-400">
          No examinations created yet. Click &quot;+ Create New Exam&quot; to begin authoring.
        </div>
      ) : (
        <div className="grid gap-4">
          {exams.map((exam) => (
            <div
              key={exam.id}
              className="flex flex-col gap-4 rounded-xl border border-neutral-800 bg-neutral-900 p-5 transition sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-neutral-100">{exam.title}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      exam.status === 'PUBLISHED'
                        ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-800'
                        : 'bg-amber-950/80 text-amber-300 border border-amber-800'
                    }`}
                  >
                    {exam.status === 'PUBLISHED' ? 'Published' : 'Draft'}
                  </span>
                </div>
                <p className="text-xs text-neutral-400">
                  {exam.adaptive ? `${exam.questionCount} calibrated items · ${exam.durationMinutes} min` :
                    `${exam.questionCount} Questions · ${exam.durationMinutes} Mins · ${exam.totalMarks} Total Marks · -${exam.negativeMarking} Negative Marking`}
                </p>
                {exam.startsAt && exam.endsAt && (
                  <p className="text-xs text-neutral-400">
                    Window: <LocalDateTime value={exam.startsAt} /> – <LocalDateTime value={exam.endsAt} />
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/dashboard/teacher/exams/${exam.id}`}
                  className={buttonClass}
                >
                  {exam.status === 'PUBLISHED' ? 'View Details' : 'Edit & Author'}
                </Link>
                {exam.status === 'PUBLISHED' && (
                  <Link
                    href={`/dashboard/teacher/exams/${exam.id}/submissions`}
                    className={`${buttonClass} border-indigo-600 text-indigo-300 hover:bg-indigo-950/30`}
                  >
                    View Submissions
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
