import { notFound } from 'next/navigation';
import { requireServerRole } from '@/lib/auth-server';
import { getLiveProctorData } from '@/lib/pilot-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { ProctorMonitorClient } from '@/components/cbt/ProctorMonitorClient';
import { isProctoringFeatureEnabled } from '@/lib/proctoring-config';

export default async function TeacherExamProctorPage(props: {
  params: Promise<{ examId: string }>;
}) {
  const auth = await requireServerRole(['TEACHER', 'ADMIN']);
  const { examId } = await props.params;

  let initialData;
  try {
    initialData = await getLiveProctorData(examId, auth.user.institutionId);
  } catch {
    notFound();
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-7xl px-4 py-8">
        <ProctorMonitorClient key={examId} examId={examId} initialData={initialData}
          liveEventsEnabled={isProctoringFeatureEnabled()} canDeleteEvidence={auth.user.role === 'ADMIN'} />
      </main>
    </div>
  );
}
