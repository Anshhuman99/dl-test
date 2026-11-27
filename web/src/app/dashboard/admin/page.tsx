import { requireServerRole } from '@/lib/auth-server';
import { getDatabasePool } from '@/lib/db';
import { DashboardHeader } from '@/components/DashboardHeader';
import { AdminUserManagement } from './AdminUserManagement';
import { PilotReadinessWidget } from '@/components/admin/PilotReadinessWidget';
import { getPilotReadinessReport } from '@/lib/pilot-service';
import { SafeUser, Role } from '@/lib/auth';
import { getPrivacyPolicy } from '@/lib/biometric-privacy';
import { ProctorPrivacySettings } from './ProctorPrivacySettings';
import Link from 'next/link';
import { isPlatformOperator } from '@/lib/platform-institutions';

export const dynamic = 'force-dynamic';

export default async function AdminDashboardPage() {
  // Server-side guard strictly enforcing ADMIN role
  const auth = await requireServerRole(['ADMIN']);

  const pool = getDatabasePool();

  const usersRes = await pool.query(
    `SELECT id, institution_id, email, name, role, created_at
     FROM users
     WHERE institution_id = $1
     ORDER BY role ASC, name ASC`,
    [auth.user.institutionId]
  );

  const initialUsers: SafeUser[] = usersRes.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    email: row.email,
    name: row.name,
    role: row.role as Role,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  const teachersCount = initialUsers.filter((u) => u.role === 'TEACHER').length;
  const studentsCount = initialUsers.filter((u) => u.role === 'STUDENT').length;
  const adminsCount = initialUsers.filter((u) => u.role === 'ADMIN').length;

  const [readinessReport, privacyPolicy, enrollments, canManageInstitutions] = await Promise.all([
    getPilotReadinessReport(),
    getPrivacyPolicy(auth.user.institutionId, pool),
    pool.query(
      `SELECT u.id, u.name, p.retention_hold AS hold
         FROM student_face_profiles p JOIN users u ON u.id = p.user_id AND u.institution_id = p.institution_id
        WHERE p.institution_id = $1 ORDER BY u.name`,
      [auth.user.institutionId],
    ),
    isPlatformOperator(auth.user.id),
  ]);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans">
      <DashboardHeader user={auth.user} institution={auth.institution} />

      <main className="flex-1 max-w-6xl w-full mx-auto p-6 md:p-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-white">
              Administrator Dashboard
            </h2>
            <p className="text-xs text-neutral-400 mt-1">
              Institution Tenant Scope: <span className="text-neutral-200 font-mono">{auth.institution.id}</span>
            </p>
          </div>
          {canManageInstitutions && (
            <Link href="/dashboard/platform" className="self-start rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 sm:self-auto">
              Manage colleges
            </Link>
          )}
        </div>

        {/* Pilot Readiness Diagnostic Widget */}
        <PilotReadinessWidget initialReport={readinessReport} />
        <ProctorPrivacySettings initialPolicy={privacyPolicy} students={enrollments.rows} />

        {/* Tenant Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-5">
            <div className="text-xs text-neutral-400 font-medium uppercase tracking-wider">
              Enrolled Students
            </div>
            <div className="text-3xl font-bold text-emerald-400 mt-2">{studentsCount}</div>
            <div className="text-[11px] text-neutral-500 mt-1">Candidates in this institution</div>
          </div>

          <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-5">
            <div className="text-xs text-neutral-400 font-medium uppercase tracking-wider">
              Faculty / Teachers
            </div>
            <div className="text-3xl font-bold text-indigo-400 mt-2">{teachersCount}</div>
            <div className="text-[11px] text-neutral-500 mt-1">Instructors authorized for CBT</div>
          </div>

          <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-5">
            <div className="text-xs text-neutral-400 font-medium uppercase tracking-wider">
              Administrators
            </div>
            <div className="text-3xl font-bold text-amber-400 mt-2">{adminsCount}</div>
            <div className="text-[11px] text-neutral-500 mt-1">Institution managers</div>
          </div>
        </div>

        {/* User Management Component */}
        <AdminUserManagement initialUsers={initialUsers} />
      </main>

      <footer className="border-t border-neutral-800 py-4 px-6 text-center text-xs text-neutral-500">
        DI Test CBT Platform &bull; Phase 02 Auth & Isolation Enforced
      </footer>
    </div>
  );
}
