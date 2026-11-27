import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireServerRole } from '@/lib/auth-server';
import { listExamSubmissions } from '@/lib/cbt-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { buttonClass } from '@/components/exams/AuthoringControls';

export default async function TeacherExamSubmissionsPage(props: {
  params: Promise<{ examId: string }>;
}) {
  const auth = await requireServerRole(['TEACHER', 'ADMIN']);
  const { examId } = await props.params;

  let data;
  try {
    data = await listExamSubmissions(examId, auth.user.institutionId);
  } catch {
    notFound();
  }

  const { examTitle, totalMarks, submissions, adaptiveScale } = data;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-6xl px-4 py-8 space-y-6">
        <div>
          <Link
            href={`/dashboard/teacher/exams/${examId}`}
            className="text-xs text-indigo-400 hover:underline"
          >
            ← Back to Exam Editor
          </Link>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold">{examTitle} — Candidate Submissions</h1>
              <p className="text-sm text-neutral-400">
                {adaptiveScale ? `Adaptive exam · ${adaptiveScale}` : `Evaluation results and submission logs. Total Exam Marks: ${totalMarks}`}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Link
                href={`/dashboard/teacher/exams/${examId}/proctor`}
                className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition"
              >
                🖥️ Live Proctor Monitor
              </Link>
              <a
                href={`/api/teacher/exams/${examId}/export`}
                download
                className="rounded-lg bg-neutral-800 px-3.5 py-2 text-xs font-semibold text-neutral-200 hover:bg-neutral-700 transition"
              >
                📥 Export CSV
              </a>
              <Link
                href={`/dashboard/teacher/exams/${examId}/analytics`}
                className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition"
              >
                📊 Analytics & Psychometrics
              </Link>
              <Link href="/dashboard/teacher/exams" className={buttonClass}>
                All Examinations
              </Link>
            </div>
          </div>
        </div>

        {submissions.length === 0 ? (
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-8 text-center text-neutral-400">
            No candidates have submitted attempts for this examination yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-900">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-neutral-800 bg-neutral-950/60 text-xs text-neutral-400 uppercase">
                <tr>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">{adaptiveScale ? 'Ability' : 'Score / Total'}</th>
                  <th className="px-5 py-3">{adaptiveScale ? 'Posterior SD' : 'Percentage'}</th>
                  <th className="px-5 py-3">Correct</th>
                  <th className="px-5 py-3">Incorrect</th>
                  <th className="px-5 py-3">Unanswered</th>
                  <th className="px-5 py-3">Submitted At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800">
                {submissions.map((sub) => {
                  const percentage =
                    sub.score !== null && sub.totalMarks > 0
                      ? Math.round((sub.score / sub.totalMarks) * 100 * 10) / 10
                      : null;

                  return (
                    <tr key={sub.attemptId} className="hover:bg-neutral-800/40">
                      <td className="px-5 py-4">
                        <div className="font-medium text-neutral-100">{sub.studentName}</div>
                        <div className="text-xs text-neutral-400">{sub.studentEmail}</div>
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            sub.status === 'SUBMITTED'
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                              : 'bg-amber-950 text-amber-300 border border-amber-800'
                          }`}
                        >
                          {sub.status}
                        </span>
                      </td>
                      <td className="px-5 py-4 font-semibold text-neutral-200">
                        {adaptiveScale ? sub.adaptive?.estimate?.theta.toFixed(2) ?? '—' : sub.score !== null ? `${sub.score} / ${sub.totalMarks}` : '—'}
                      </td>
                      <td className="px-5 py-4">
                        {adaptiveScale ? sub.adaptive?.estimate?.standardError.toFixed(2) ?? '—' : percentage !== null ? (
                          <span
                            className={`font-semibold ${
                              percentage >= 50 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {percentage}%
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-5 py-4 text-emerald-400 font-medium">
                        {sub.correctCount}
                      </td>
                      <td className="px-5 py-4 text-rose-400 font-medium">
                        {sub.incorrectCount}
                      </td>
                      <td className="px-5 py-4 text-neutral-400">{sub.unansweredCount}</td>
                      <td className="px-5 py-4 text-xs text-neutral-400">
                        {sub.submittedAt ? new Date(sub.submittedAt).toLocaleString() : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
