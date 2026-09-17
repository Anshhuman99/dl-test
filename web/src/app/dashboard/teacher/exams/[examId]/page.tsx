import { notFound } from 'next/navigation';
import { requireServerRole } from '@/lib/auth-server';
import { getExamById } from '@/lib/cbt-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { ExamEditor } from '@/components/exams/ExamEditor';

export default async function TeacherExamDetailPage(props: {
  params: Promise<{ examId: string }>;
}) {
  const auth = await requireServerRole(['TEACHER', 'ADMIN']);
  const { examId } = await props.params;

  const exam = await getExamById(examId, auth.user.institutionId);
  if (!exam) {
    notFound();
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-5xl px-4 py-8">
        <ExamEditor initialExam={exam} />
      </main>
    </div>
  );
}
