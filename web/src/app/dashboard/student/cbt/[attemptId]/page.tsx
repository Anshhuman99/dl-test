import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireServerRole } from '@/lib/auth-server';
import { getAttemptState } from '@/lib/cbt-service';
import { CbtExamPlayer } from '@/components/cbt/CbtExamPlayer';
import { isProctoringFeatureEnabled } from '@/lib/proctoring-config';
import { webcamSamplingInterval } from '@/lib/webcam-observation';
import { getPrivacyPolicy } from '@/lib/biometric-privacy';

export default async function StudentCbtPage(props: {
  params: Promise<{ attemptId: string }>;
}) {
  const auth = await requireServerRole(['STUDENT']);
  const { attemptId } = await props.params;

  let attempt;
  try {
    attempt = await getAttemptState(attemptId, auth.user.institutionId, auth.user.id);
  } catch {
    notFound();
  }

  if (attempt.isDisqualified) {
    return (
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-12">
        <h1 className="text-xl font-semibold">Exam attempt disqualified</h1>
        <p>Your invigilator can review the security audit log for this attempt.</p>
        <Link href="/dashboard/student" className="underline">Return to dashboard</Link>
      </main>
    );
  }

  // If already submitted, redirect to result screen
  if (attempt.status === 'SUBMITTED') {
    redirect(`/dashboard/student/cbt/${attemptId}/result`);
  }

  const webcamIntervalMs = isProctoringFeatureEnabled() ? webcamSamplingInterval() : null;
  const privacyPolicy = webcamIntervalMs ? await getPrivacyPolicy(auth.user.institutionId) : null;
  return <CbtExamPlayer
    key={attemptId}
    initialAttempt={attempt}
    webcamIntervalMs={webcamIntervalMs}
    webcamEvidenceMode={privacyPolicy?.evidenceMode}
  />;
}
