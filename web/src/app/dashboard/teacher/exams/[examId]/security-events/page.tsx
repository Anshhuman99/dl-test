import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DashboardHeader } from '@/components/DashboardHeader';
import { requireServerRole } from '@/lib/auth-server';
import { getExamSecurityOverview } from '@/lib/security-service';
import { ServiceError } from '@/lib/cbt-service';

export default async function ExamSecurityEventsPage({ params }: {
  params: Promise<{ examId: string }>;
}) {
  const auth = await requireServerRole(['TEACHER', 'ADMIN']);
  const { examId } = await params;
  let overview;
  try {
    overview = await getExamSecurityOverview(examId, auth.user.institutionId);
  } catch (error) {
    if (error instanceof ServiceError && error.status === 404) notFound();
    throw error;
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-8">
        <Link href={`/dashboard/teacher/exams/${examId}/proctor`} className="text-sm underline">
          Back to proctor monitor
        </Link>
        <h1 className="text-xl font-semibold">Security audit log</h1>
        <p>{overview.totalEvents} events · {overview.warningCount} warnings · {overview.criticalCount} critical</p>
        {overview.attempts.length === 0 ? <p>No exam attempts yet.</p> : (
          <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
            {overview.attempts.map((attempt) => (
              <li key={attempt.attemptId} className="space-y-1 p-4">
                <Link href={`/dashboard/teacher/attempts/${attempt.attemptId}/security-events`} className="underline">
                  {attempt.studentName}
                </Link>
                <p className="text-sm text-neutral-400">
                  {attempt.violationCount} violations · {attempt.integrityScore}% integrity
                  {attempt.isDisqualified && ' · Disqualified'}
                </p>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
