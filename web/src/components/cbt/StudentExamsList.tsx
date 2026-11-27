'use client';

import { LocalDateTime } from '../LocalDateTime';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { StudentExamSummary } from '@/lib/exam-types';
import { buttonClass, ErrorNotice, primaryClass } from '../exams/AuthoringControls';

export function StudentExamsList({ initialExams }: { initialExams: StudentExamSummary[] }) {
  const router = useRouter();
  const [exams] = useState<StudentExamSummary[]>(initialExams);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const handleStartExam = async (examId: string) => {
    setStartingId(examId);
    setError('');

    try {
      const res = await fetch(`/api/student/exams/${examId}/start`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to start examination.');
      }
      router.push(`/dashboard/student/cbt/${data.attempt.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not start examination.');
      setStartingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-bold text-neutral-100">Scheduled Examinations</h3>
          <p className="text-xs text-neutral-400">
            Available Computer-Based Tests assigned by your institution teachers.
          </p>
        </div>
      </div>

      <ErrorNotice message={error} />

      {exams.length === 0 ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-6 text-center text-neutral-400 text-sm">
          No published examinations currently available for your institution.
        </div>
      ) : (
        <div className="grid gap-4">
          {exams.map((exam) => {
            const isStarting = startingId === exam.id;
            const isSubmitted = exam.attemptStatus === 'SUBMITTED';
            const isInProgress = exam.attemptStatus === 'IN_PROGRESS';
            const isEnded = exam.status === 'ENDED';
            const isUpcoming = exam.status === 'UPCOMING';

            return (
              <div
                key={exam.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-neutral-800 bg-neutral-900 p-5"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-neutral-100">{exam.title}</span>
                    {isSubmitted && (
                      <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold bg-emerald-950 text-emerald-300 border border-emerald-800">
                        {exam.adaptive ? 'Completed · Adaptive exam' : `Completed · Score: ${exam.score} / ${exam.totalMarks}`}
                      </span>
                    )}
                    {isInProgress && (
                      <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold bg-amber-950 text-amber-300 border border-amber-800 animate-pulse">
                        In Progress
                      </span>
                    )}
                    {!exam.attemptStatus && (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          isUpcoming
                            ? 'bg-neutral-800 text-neutral-300'
                            : isEnded
                            ? 'bg-rose-950/60 text-rose-400 border border-rose-900'
                            : 'bg-indigo-950 text-indigo-300 border border-indigo-800'
                        }`}
                      >
                        {exam.status}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-neutral-400">
                    Duration: {exam.durationMinutes} Mins · {exam.adaptive ? 'Adaptive exam' : `Total Marks: ${exam.totalMarks} · Negative Marking: -${exam.negativeMarking}`}
                  </p>

                  {exam.startsAt && exam.endsAt && (
                    <p className="text-xs text-neutral-500">
                      Window: <LocalDateTime value={exam.startsAt} /> – <LocalDateTime value={exam.endsAt} />
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {isSubmitted ? (
                    <Link
                      href={`/dashboard/student/cbt/${exam.attemptId}/result`}
                      className={buttonClass}
                    >
                      View Result
                    </Link>
                  ) : isInProgress ? (
                    <Link
                      href={`/dashboard/student/cbt/${exam.attemptId}`}
                      className={`${primaryClass} bg-amber-600 hover:bg-amber-500`}
                    >
                      Resume Exam →
                    </Link>
                  ) : isEnded ? (
                    <span className="text-xs text-neutral-500 font-medium">Exam Ended</span>
                  ) : isUpcoming ? (
                    <span className="text-xs text-neutral-400 font-medium">Starts Soon</span>
                  ) : (
                    <button
                      type="button"
                      disabled={isStarting}
                      className={primaryClass}
                      onClick={() => handleStartExam(exam.id)}
                    >
                      {isStarting ? 'Starting…' : 'Start Exam →'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
