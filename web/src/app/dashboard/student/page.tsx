import { requireServerRole } from '@/lib/auth-server';
import { DashboardHeader } from '@/components/DashboardHeader';
import { StudentProfileCard } from './StudentProfileCard';

export const dynamic = 'force-dynamic';

export default async function StudentDashboardPage() {
  // Server-side guard: Only authenticated STUDENT can access
  const auth = await requireServerRole(['STUDENT']);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans">
      <DashboardHeader user={auth.user} institution={auth.institution} />

      <main className="flex-1 max-w-4xl w-full mx-auto p-6 md:p-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-white">Student Candidate Portal</h2>
            <p className="text-xs text-neutral-400 mt-1">
              Registered Candidate at <span className="text-neutral-200">{auth.institution.name}</span>
            </p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-emerald-950/80 text-emerald-300 border border-emerald-800/80 self-start sm:self-auto">
            STUDENT Role
          </span>
        </div>

        {/* Phase Scope Boundary Notice */}
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-xs text-neutral-400 flex items-start gap-3">
          <div className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
          <div>
            <span className="font-semibold text-neutral-200">Phase 02 Scope: </span>
            Computer-Based Test (CBT) interface and real-time exam taking are scheduled for Phase 04 per ROADMAP.md. In Phase 02, your account identity and institutional affiliation are verified.
          </div>
        </div>

        {/* Candidate Profile Details & Tamper Testing */}
        <StudentProfileCard user={auth.user} institution={auth.institution} />
      </main>

      <footer className="border-t border-neutral-800 py-4 px-6 text-center text-xs text-neutral-500">
        DI Test CBT Platform &bull; Phase 02 Auth & Isolation Enforced
      </footer>
    </div>
  );
}
