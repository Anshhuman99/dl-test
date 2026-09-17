import { requireServerRole } from '@/lib/auth-server';
import { listStudentAvailableExams } from '@/lib/cbt-service';
import { DashboardHeader } from '@/components/DashboardHeader';
import { StudentProfileCard } from './StudentProfileCard';
import { StudentExamsList } from '@/components/cbt/StudentExamsList';

export const dynamic = 'force-dynamic';

export default async function StudentDashboardPage() {
  // Server-side guard: Only authenticated STUDENT can access
  const auth = await requireServerRole(['STUDENT']);

  const exams = await listStudentAvailableExams(auth.user.institutionId, auth.user.id);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans">
      <DashboardHeader user={auth.user} institution={auth.institution} />

      <main className="flex-1 max-w-4xl w-full mx-auto p-6 md:p-10 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-white">Student Candidate Portal</h2>
            <p className="text-xs text-neutral-400 mt-1">
              Registered Candidate at <span className="text-neutral-200">{auth.institution.name}</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <a
              href="/dashboard/student/results"
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 transition"
            >
              📊 My Results History
            </a>
            <span className="px-3 py-1 rounded-full text-xs font-semibold bg-emerald-950/80 text-emerald-300 border border-emerald-800/80 self-start sm:self-auto">
              STUDENT Role
            </span>
          </div>
        </div>

        {/* Scheduled Examinations List (Phases 04 & 05) */}
        <StudentExamsList initialExams={exams} />

        {/* Candidate Profile Details */}
        <StudentProfileCard user={auth.user} institution={auth.institution} />
      </main>

      <footer className="border-t border-neutral-800 py-4 px-6 text-center text-xs text-neutral-500">
        DI Test CBT Platform &bull; Phases 01–05 Multi-Tenant Testing System
      </footer>
    </div>
  );
}
