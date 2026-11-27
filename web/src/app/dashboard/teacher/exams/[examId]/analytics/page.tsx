import { AdaptiveAnalyticsView } from '@/components/exams/AdaptiveAnalyticsView';
import { getAdaptiveExamReport } from '@/lib/adaptive-reporting';
import { getDatabasePool } from '@/lib/db';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireServerRole } from '@/lib/auth-server';
import { getExamAnalytics } from '@/lib/cbt-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { buttonClass } from '@/components/exams/AuthoringControls';

export default async function TeacherExamAnalyticsPage(props: {
  params: Promise<{ examId: string }>;
}) {
  const auth = await requireServerRole(['TEACHER', 'ADMIN']);
  const { examId } = await props.params;

  const adaptive = await getAdaptiveExamReport(getDatabasePool(), examId, auth.user.institutionId);
  if (adaptive) return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <AdaptiveAnalyticsView examId={examId} report={adaptive} />
    </div>
  );

  let analytics;
  try {
    analytics = await getExamAnalytics(examId, auth.user.institutionId);
  } catch {
    notFound();
  }

  const {
    examTitle,
    totalMarks,
    passPercentage,
    totalAttempts,
    submittedAttempts,
    completionRate,
    averageScore,
    medianScore,
    highestScore,
    lowestScore,
    standardDeviation,
    passRate,
    scoreDistribution,
    questionItemAnalysis,
    subjectPerformance,
  } = analytics;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-6xl px-4 py-8 space-y-8">
        {/* Header & Actions */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-6">
          <div>
            <div className="flex items-center gap-3 text-xs text-neutral-400">
              <Link
                href={`/dashboard/teacher/exams/${examId}`}
                className="text-indigo-400 hover:underline"
              >
                ← Back to Exam Editor
              </Link>
              <span>•</span>
              <Link
                href={`/dashboard/teacher/exams/${examId}/submissions`}
                className="text-indigo-400 hover:underline"
              >
                Candidate Submissions
              </Link>
            </div>
            <h1 className="mt-2 text-2xl font-bold">{examTitle} — Examination Analytics</h1>
            <p className="text-sm text-neutral-400">
              Psychometrics, score distributions, item analysis, and performance diagnostics. Total Marks: {totalMarks} | Pass Threshold: {passPercentage}%
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href={`/dashboard/teacher/exams/${examId}/proctor`}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 transition"
            >
              🖥️ Live Proctor
            </Link>
            <a
              href={`/api/teacher/exams/${examId}/export`}
              download
              className="rounded-lg bg-neutral-800 px-4 py-2 text-sm font-medium text-neutral-200 hover:bg-neutral-700 transition"
            >
              📥 Export Results (CSV)
            </a>
            <Link
              href={`/dashboard/teacher/exams/${examId}/submissions`}
              className={buttonClass}
            >
              View All Submissions
            </Link>
          </div>
        </div>

        {/* Aggregate KPI Cards */}
        <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5">
            <div className="text-xs uppercase tracking-wider text-neutral-400">Candidates & Submissions</div>
            <div className="mt-2 text-2xl font-bold text-neutral-100">
              {submittedAttempts} <span className="text-sm font-normal text-neutral-400">/ {totalAttempts}</span>
            </div>
            <div className="mt-1 text-xs text-neutral-400">
              {completionRate}% completion rate
            </div>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5">
            <div className="text-xs uppercase tracking-wider text-neutral-400">Score Metrics</div>
            <div className="mt-2 text-2xl font-bold text-indigo-400">
              {averageScore} <span className="text-sm font-normal text-neutral-400">avg</span>
            </div>
            <div className="mt-1 text-xs text-neutral-400">
              Median: {medianScore} | Std Dev: {standardDeviation}
            </div>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5">
            <div className="text-xs uppercase tracking-wider text-neutral-400">Score Range</div>
            <div className="mt-2 text-2xl font-bold text-emerald-400">
              {highestScore} <span className="text-sm font-normal text-neutral-400">max</span>
            </div>
            <div className="mt-1 text-xs text-neutral-400">
              Lowest score: {lowestScore} / {totalMarks}
            </div>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5">
            <div className="text-xs uppercase tracking-wider text-neutral-400">Pass Rate</div>
            <div className="mt-2 text-2xl font-bold text-amber-400">
              {passRate}%
            </div>
            <div className="mt-1 text-xs text-neutral-400">
              Pass cutoff: {passPercentage}% ({((passPercentage / 100) * totalMarks).toFixed(1)} marks)
            </div>
          </div>
        </section>

        {/* Score Distribution & Subject Performance */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Score Distribution Histogram */}
          <section className="lg:col-span-2 rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Score Distribution Bins</h2>
              <span className="text-xs text-neutral-400">Based on submitted attempts</span>
            </div>
            <div className="space-y-3">
              {scoreDistribution.map((bin) => (
                <div key={bin.range} className="space-y-1">
                  <div className="flex justify-between text-xs text-neutral-300">
                    <span className="font-medium">{bin.range} ({bin.min}–{bin.max} marks)</span>
                    <span>{bin.count} candidates ({bin.percentage}%)</span>
                  </div>
                  <div className="h-3 w-full rounded-full bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-500 transition-all duration-500"
                      style={{ width: `${Math.max(bin.percentage, bin.count > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Subject Performance Breakdown */}
          <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-4">
            <h2 className="text-lg font-semibold">Subject Breakdown</h2>
            {subjectPerformance.length === 0 ? (
              <p className="text-sm text-neutral-400">No subject metadata available.</p>
            ) : (
              <div className="space-y-4">
                {subjectPerformance.map((subj) => (
                  <div key={subj.subject} className="rounded-lg border border-neutral-800 bg-neutral-950/50 p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-sm font-medium">
                      <span className="text-neutral-200">{subj.subject}</span>
                      <span className="text-indigo-400 font-semibold">{subj.averageAccuracy}%</span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-neutral-400">
                      <span>{subj.questionCount} question(s)</span>
                      <span>Total: {subj.totalMarks} marks</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-neutral-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${subj.averageAccuracy}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {analytics.reliability && (
          <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-4">
            <h2 className="font-semibold">Internal consistency (KR-20)</h2>
            <p className="text-sm text-neutral-300">
              {analytics.reliability.value === null ? 'Insufficient data' : analytics.reliability.value.toFixed(2)}
              {' · '}{analytics.reliability.sampleSize} submitted candidates
            </p>
          </section>
        )}
        {/* Question-Level Item Analysis (Psychometrics) */}
        <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold">Question Item Analysis & Psychometrics</h2>
            <p className="text-xs text-neutral-400 mt-1">
              Evaluating question facility (difficulty index P) and discrimination power (D-index).
            </p>
          </div>

          {questionItemAnalysis.length === 0 ? (
            <div className="p-8 text-center text-neutral-400">
              No questions found for this examination.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-neutral-800 bg-neutral-950/60 text-xs text-neutral-400 uppercase">
                  <tr>
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Question</th>
                    <th className="px-4 py-3">Subject / Topic</th>
                    <th className="px-4 py-3">Correct Key</th>
                    <th className="px-4 py-3">Difficulty (P)</th>
                    <th className="px-4 py-3">Discrimination (D)</th>
                    <th className="px-4 py-3">Distractor Counts (A | B | C | D | -)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800">
                  {questionItemAnalysis.map((item) => {
                    const diffBadge =
                      item.difficultyIndex >= 0.75
                        ? 'bg-emerald-950/80 text-emerald-400 border-emerald-800'
                        : item.difficultyIndex >= 0.4
                        ? 'bg-blue-950/80 text-blue-400 border-blue-800'
                        : 'bg-rose-950/80 text-rose-400 border-rose-800';

                    const discBadge =
                      item.discriminationIndex >= 0.3
                        ? 'bg-emerald-950/80 text-emerald-400 border-emerald-800'
                        : item.discriminationIndex >= 0.15
                        ? 'bg-amber-950/80 text-amber-400 border-amber-800'
                        : 'bg-neutral-800 text-neutral-300 border-neutral-700';

                    return (
                      <tr key={item.questionId} className="hover:bg-neutral-800/40">
                        <td className="px-4 py-3 font-semibold text-neutral-300">Q{item.position}</td>
                        <td className="px-4 py-3 max-w-xs truncate text-neutral-200 font-medium" title={item.text}>
                          {item.text}
                        </td>
                        <td className="px-4 py-3 text-xs text-neutral-400">
                          {item.subject || 'General'}{item.topic ? ` / ${item.topic}` : ''}
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-emerald-400">
                          Option {item.correctOptionLabel}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border ${diffBadge}`}>
                            P = {item.difficultyIndex}
                            <span className="text-[10px]">
                              ({item.correctCount}/{item.totalAttempts})
                            </span>
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border ${discBadge}`}>
                            D = {item.discriminationIndex >= 0 ? `+${item.discriminationIndex}` : item.discriminationIndex}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-neutral-300">
                          <span className={item.correctOptionLabel === 'A' ? 'text-emerald-400 font-bold' : ''}>A:{item.optionDistribution.A}</span>{' | '}
                          <span className={item.correctOptionLabel === 'B' ? 'text-emerald-400 font-bold' : ''}>B:{item.optionDistribution.B}</span>{' | '}
                          <span className={item.correctOptionLabel === 'C' ? 'text-emerald-400 font-bold' : ''}>C:{item.optionDistribution.C}</span>{' | '}
                          <span className={item.correctOptionLabel === 'D' ? 'text-emerald-400 font-bold' : ''}>D:{item.optionDistribution.D}</span>{' | '}
                          <span className="text-neutral-500">Unanswered:{item.optionDistribution.unselected}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
