import Link from 'next/link';
import { requireServerRole } from '@/lib/auth-server';
import { getDatabasePool } from '@/lib/db';
import { DashboardHeader } from '@/components/DashboardHeader';
import { TeacherStudentsList } from './TeacherStudentsList';
import { SafeUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function TeacherDashboardPage() {
  // Enforce server-side role check: TEACHER or ADMIN
  const auth = await requireServerRole(['TEACHER', 'ADMIN']);

  const pool = getDatabasePool();

  const studentsRes = await pool.query(
    `SELECT id, institution_id, email, name, role, created_at
     FROM users
     WHERE institution_id = $1 AND role = 'STUDENT'
     ORDER BY name ASC`,
    [auth.user.institutionId]
  );

  const students: SafeUser[] = studentsRes.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans">
      <DashboardHeader user={auth.user} institution={auth.institution} />

      <main className="flex-1 max-w-6xl w-full mx-auto p-6 md:p-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-white">Teacher Dashboard</h2>
            <p className="text-xs text-neutral-400 mt-1">
              Institution Tenant Scope: <span className="text-neutral-200 font-mono">{auth.institution.name}</span> ({auth.institution.id})
            </p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-indigo-950/80 text-indigo-300 border border-indigo-800/80 self-start sm:self-auto">
            TEACHER Privilege
          </span>
        </div>

        {/* Exam Authoring Navigation (Phase 03 - 05) */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border border-indigo-900/60 bg-indigo-950/20 p-5">
          <div>
            <h3 className="text-base font-semibold text-neutral-100">Examination Authoring & Assessment</h3>
            <p className="text-xs text-neutral-400 mt-1">
              Create and configure exams, author MCQ questions, publish CBT tests, and review student evaluation results.
            </p>
          </div>
          <Link
            href="/dashboard/teacher/exams"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 transition shrink-0"
          >
            Manage Examinations →
          </Link>
        </div>

        {/* Students List and ID Access Testing */}
        <TeacherStudentsList students={students} />
      </main>

      <footer className="border-t border-neutral-800 py-4 px-6 text-center text-xs text-neutral-500">
        DI Test CBT Platform &bull; Phase 02 Auth & Isolation Enforced
      </footer>
    </div>
  );
}
