import Link from 'next/link';
import { requireServerRole } from '@/lib/auth-server';
import { listStudentResults } from '@/lib/cbt-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { buttonClass } from '@/components/exams/AuthoringControls';

export default async function StudentResultsPage() {
  const auth = await requireServerRole(['STUDENT']);
  const results = await listStudentResults(auth.user.id, auth.user.institutionId);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-5xl px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-4">
          <div>
            <Link
              href="/dashboard/student"
              className="text-xs text-indigo-400 hover:underline"
            >
              ← Back to Student Dashboard
            </Link>
            <h1 className="mt-2 text-2xl font-bold">My Examination History & Results</h1>
            <p className="text-sm text-neutral-400">
              View your past performance, percentage scores, institutional rank, and question reviews.
            </p>
          </div>
          <Link href="/dashboard/student" className={buttonClass}>
            Active Examinations
          </Link>
        </div>

        {results.length === 0 ? (
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-12 text-center text-neutral-400">
            <p className="text-base font-medium text-neutral-300">No examination attempts found.</p>
            <p className="text-xs mt-1">Once you attempt and submit an examination, your results will appear here.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {results.map((item) => {
              const isSubmitted = item.status === 'SUBMITTED';
              const passBadge = item.passed
                ? 'bg-emerald-950/80 text-emerald-400 border-emerald-800'
                : 'bg-rose-950/80 text-rose-400 border-rose-800';

              return (
                <div
                  key={item.attemptId}
                  className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 flex flex-wrap items-center justify-between gap-4 hover:border-neutral-700 transition"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-semibold text-neutral-100">{item.examTitle}</h2>
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full border ${
                          isSubmitted
                            ? 'bg-neutral-800 text-neutral-300 border-neutral-700'
                            : 'bg-amber-950/80 text-amber-400 border-amber-800'
                        }`}
                      >
                        {item.status}
                      </span>
                      {isSubmitted && item.passed !== null && (
                        <span className={`text-xs px-2 py-0.5 rounded-full border ${passBadge}`}>
                          {item.passed ? 'PASSED' : 'NEEDS IMPROVEMENT'}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-400">
                      <span>Started: {new Date(item.startedAt).toLocaleString()}</span>
                      {item.submittedAt && (
                        <span>Submitted: {new Date(item.submittedAt).toLocaleString()}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-6">
                    {isSubmitted && item.adaptive ? (
                      <div className="text-right text-sm text-neutral-300">
                        {item.adaptive.estimate ? `Ability ${item.adaptive.estimate.theta.toFixed(2)}` : 'Adaptive exam completed'}
                      </div>
                    ) : isSubmitted && item.score !== null ? (
                      <div className="text-right">
                        <div className="text-xl font-bold text-indigo-400">
                          {item.score} <span className="text-xs text-neutral-400">/ {item.totalMarks}</span>
                        </div>
                        <div className="text-xs text-neutral-400">
                          {item.percentage}% {item.rank && `• Rank ${item.rank} of ${item.totalCandidates}`}
                        </div>
                      </div>
                    ) : (
                      <div className="text-sm text-neutral-400 italic">In Progress</div>
                    )}

                    <div className="flex items-center gap-2">
                      {isSubmitted ? (
                        <Link
                          href={`/dashboard/student/cbt/${item.attemptId}/result`}
                          className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 transition"
                        >
                          {item.adaptive ? 'View result' : 'Scorecard & Review'}
                        </Link>
                      ) : (
                        <Link
                          href={`/dashboard/student/cbt/${item.attemptId}`}
                          className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 transition"
                        >
                          Resume Exam
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
