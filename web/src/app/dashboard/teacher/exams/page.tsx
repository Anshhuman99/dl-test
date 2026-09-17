import { requireServerRole } from '@/lib/auth-server';
import { listTeacherExams } from '@/lib/cbt-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { ExamList } from '@/components/exams/ExamList';

export default async function TeacherExamsPage() {
  const auth = await requireServerRole(['TEACHER', 'ADMIN']);
  const exams = await listTeacherExams(auth.user.institutionId);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-6xl px-4 py-8">
        <ExamList initialExams={exams} />
      </main>
    </div>
  );
}
