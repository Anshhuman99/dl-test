import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireServerRole } from '@/lib/auth-server';
import { getAttemptResult, getStudentAttemptReview } from '@/lib/cbt-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { buttonClass } from '@/components/exams/AuthoringControls';

export default async function StudentExamResultPage(props: {
  params: Promise<{ attemptId: string }>;
}) {
  const auth = await requireServerRole(['STUDENT']);
  const { attemptId } = await props.params;

  let result;
  let review;
  try {
    result = await getAttemptResult(attemptId, auth.user.institutionId, auth.user.id);
    if (!result.adaptive) review = await getStudentAttemptReview(attemptId, auth.user.institutionId, auth.user.id);
  } catch {
    notFound();
  }

  const isPassed = (result.percentage ?? 0) >= 40;
  const adaptive = result.adaptive;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans">
      <DashboardHeader user={auth.user} institution={auth.institution} />

      <main className="flex-1 max-w-4xl w-full mx-auto p-6 md:p-10 space-y-8">
        {/* Scorecard Hero */}
        <div className="rounded-2xl border border-neutral-800 bg-neutral-900 p-8 space-y-8 text-center">
          <div className="space-y-2">
            <span className="inline-block rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider bg-emerald-950 border border-emerald-800 text-emerald-300">
              Examination Completed & Evaluated
            </span>
            <h1 className="text-3xl font-bold text-neutral-100">{result.examTitle}</h1>
            <p className="text-sm text-neutral-400">
              Submitted at {new Date(result.submittedAt).toLocaleString()}
            </p>
          </div>

          {adaptive ? (
            <div className="mx-auto max-w-sm space-y-2 rounded-xl border border-neutral-800 bg-neutral-950 p-5">
              <h2 className="text-lg font-semibold">Estimated ability</h2>
              <p className="text-neutral-300">Scale {adaptive.scale}</p>
              {adaptive.estimate ? <>
                <p className="text-4xl font-bold">{adaptive.estimate.theta.toFixed(2)}</p>
                <p className="text-sm text-neutral-400">Posterior standard deviation {adaptive.estimate.standardError.toFixed(2)}</p>
              </> : <p className="text-neutral-400">No ability estimate is available.</p>}
            </div>
          ) : <div className="max-w-xs mx-auto rounded-2xl border border-neutral-800 bg-neutral-950 p-6 space-y-3">
            <div className="text-xs uppercase font-semibold text-neutral-400">Score Obtained</div>
            <div className="text-5xl font-black tracking-tight text-white">
              {result.score} <span className="text-xl font-normal text-neutral-500">/ {result.totalMarks}</span>
            </div>
            <div
              className={`text-lg font-bold ${
                isPassed ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {result.percentage}% Accuracy
            </div>
            {review && (
              <div className="text-xs text-neutral-400 pt-1">
                Institutional Rank: <span className="text-neutral-200 font-semibold">#{review.rank}</span> of {review.totalCandidates} candidates
              </div>
            )}
          </div>}

          {/* Metrics Breakdown Grid */}
          <div className="grid grid-cols-3 gap-4 max-w-md mx-auto text-center">
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-4">
              <div className="text-2xl font-bold text-emerald-400">{result.correctCount}</div>
              <div className="text-xs text-neutral-400 mt-1">Correct</div>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-4">
              <div className="text-2xl font-bold text-rose-400">{result.incorrectCount}</div>
              <div className="text-xs text-neutral-400 mt-1">Incorrect</div>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-4">
              <div className="text-2xl font-bold text-neutral-400">{result.unansweredCount}</div>
              <div className="text-xs text-neutral-400 mt-1">Unanswered</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-4 border-t border-neutral-800">
            <Link href="/dashboard/student" className={buttonClass}>
              Student Dashboard
            </Link>
            <Link
              href="/dashboard/student/results"
              className="rounded-lg border border-neutral-700 bg-neutral-800 px-4 py-2 text-sm font-semibold text-neutral-200 hover:bg-neutral-700 transition"
            >
              All My Results
            </Link>
          </div>
        </div>

        {/* Detailed Question Review Section */}
        {review && review.questions.length > 0 && (
          <div className="space-y-6">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <h2 className="text-xl font-bold text-neutral-100">Question-by-Question Review</h2>
              <span className="text-xs text-neutral-400">
                {review.questions.length} questions evaluated
              </span>
            </div>

            <div className="space-y-4">
              {review.questions.map((q) => {
                const statusBorder = q.isCorrect
                  ? 'border-emerald-800/80 bg-emerald-950/10'
                  : q.selectedOptionId
                  ? 'border-rose-800/80 bg-rose-950/10'
                  : 'border-neutral-800 bg-neutral-900';

                return (
                  <div
                    key={q.questionId}
                    className={`rounded-xl border p-5 space-y-4 ${statusBorder}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800/60 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-neutral-400">
                          Question {q.position}
                        </span>
                        {q.subject && (
                          <span className="rounded bg-neutral-800 px-2 py-0.5 text-[11px] text-neutral-300">
                            {q.subject}
                          </span>
                        )}
                        {q.topic && (
                          <span className="rounded bg-neutral-800/80 px-2 py-0.5 text-[11px] text-neutral-400">
                            {q.topic}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            q.isCorrect
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                              : q.selectedOptionId
                              ? 'bg-rose-950 text-rose-300 border border-rose-800'
                              : 'bg-neutral-800 text-neutral-400 border border-neutral-700'
                          }`}
                        >
                          {q.isCorrect
                            ? `Correct (+${q.marksAwarded})`
                            : q.selectedOptionId
                            ? `Incorrect (${q.marksAwarded})`
                            : 'Unanswered (0)'}
                        </span>
                      </div>
                    </div>

                    <p className="text-base font-medium text-neutral-100">{q.text}</p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      {q.options.map((opt) => {
                        const isSelected = q.selectedOptionId === opt.id;
                        const isCorrectKey = opt.isCorrect;

                        let optClass = 'border-neutral-800 bg-neutral-950/50 text-neutral-300';
                        if (isCorrectKey) {
                          optClass = 'border-emerald-700 bg-emerald-950/40 text-emerald-200 font-medium';
                        } else if (isSelected && !isCorrectKey) {
                          optClass = 'border-rose-700 bg-rose-950/40 text-rose-200';
                        }

                        return (
                          <div
                            key={opt.id}
                            className={`rounded-lg border p-3 text-sm flex items-start justify-between gap-3 ${optClass}`}
                          >
                            <div className="flex items-start gap-2.5">
                              <span className="font-mono font-bold text-xs uppercase text-neutral-400 mt-0.5">
                                {opt.label}.
                              </span>
                              <span>{opt.text}</span>
                            </div>
                            <div className="flex flex-col items-end gap-1">
                              {isCorrectKey && (
                                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 bg-emerald-950 px-1.5 py-0.5 rounded">
                                  Correct Key
                                </span>
                              )}
                              {isSelected && (
                                <span
                                  className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                                    isCorrectKey
                                      ? 'text-emerald-300 bg-emerald-900/60'
                                      : 'text-rose-300 bg-rose-900/60'
                                  }`}
                                >
                                  Your Choice
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-neutral-800 py-4 px-6 text-center text-xs text-neutral-500">
        DI Test CBT Platform &bull; Server-Authoritative Evaluation & Item Analysis
      </footer>
    </div>
  );
}

