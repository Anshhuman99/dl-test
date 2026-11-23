import { notFound } from 'next/navigation';
import { DashboardHeader } from '@/components/DashboardHeader';
import { LocalDateTime } from '@/components/LocalDateTime';
import { requireServerRole } from '@/lib/auth-server';
import { getAttemptSecuritySummary } from '@/lib/security-service';
import { ServiceError } from '@/lib/cbt-service';

export default async function AttemptSecurityEventsPage({ params }: {
  params: Promise<{ attemptId: string }>;
}) {
  const auth = await requireServerRole(['TEACHER', 'ADMIN']);
  const { attemptId } = await params;
  let summary;
  try {
    summary = await getAttemptSecuritySummary(attemptId, auth.user.institutionId);
  } catch (error) {
    if (error instanceof ServiceError && error.status === 404) notFound();
    throw error;
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-8">
        <h1 className="text-xl font-semibold">Security audit log for {summary.studentName}</h1>
        <p>{summary.totalEvents} events · {summary.integrityScore}% integrity</p>
        {summary.isDisqualified && (
          <p className="text-amber-300">Disqualified{summary.disqualificationReason && ` · ${summary.disqualificationReason}`}</p>
        )}
        {summary.events.length === 0 ? <p>No security events recorded.</p> : (
          <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
            {summary.events.map((event) => (
              <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                <span>{event.eventType.replaceAll('_', ' ')} · {event.severity}</span>
                <span className="text-sm text-neutral-400"><LocalDateTime value={event.createdAt} /></span>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
