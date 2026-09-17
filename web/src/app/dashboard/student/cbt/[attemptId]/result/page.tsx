import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireServerRole } from '@/lib/auth-server';
import { getAttemptResult } from '@/lib/cbt-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { buttonClass } from '@/components/exams/AuthoringControls';

export default async function StudentExamResultPage(props: {
  params: Promise<{ attemptId: string }>;
}) {
  const auth = await requireServerRole(['STUDENT']);
  const { attemptId } = await props.params;

  let result;
  try {
    result = await getAttemptResult(attemptId, auth.user.institutionId, auth.user.id);
  } catch {
    notFound();
  }

  const isPassed = result.percentage >= 50;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans">
      <DashboardHeader user={auth.user} institution={auth.institution} />

      <main className="flex-1 max-w-4xl w-full mx-auto p-6 md:p-10 space-y-8">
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

          {/* Score Circle Card */}
          <div className="max-w-xs mx-auto rounded-2xl border border-neutral-800 bg-neutral-950 p-6 space-y-3">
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
          </div>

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

          <div className="pt-4 border-t border-neutral-800">
            <Link href="/dashboard/student" className={buttonClass}>
              Return to Student Dashboard
            </Link>
          </div>
        </div>
      </main>

      <footer className="border-t border-neutral-800 py-4 px-6 text-center text-xs text-neutral-500">
        DI Test CBT Platform &bull; Server-Authoritative Evaluation
      </footer>
    </div>
  );
}
