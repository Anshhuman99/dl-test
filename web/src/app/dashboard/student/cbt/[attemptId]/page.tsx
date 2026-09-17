import { notFound, redirect } from 'next/navigation';
import { requireServerRole } from '@/lib/auth-server';
import { getAttemptState } from '@/lib/cbt-service';
import { CbtExamPlayer } from '@/components/cbt/CbtExamPlayer';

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

  // If already submitted, redirect to result screen
  if (attempt.status === 'SUBMITTED') {
    redirect(`/dashboard/student/cbt/${attemptId}/result`);
  }

  return <CbtExamPlayer initialAttempt={attempt} />;
}
