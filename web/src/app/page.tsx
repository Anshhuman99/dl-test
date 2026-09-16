import Link from 'next/link';
import { checkDatabaseHealth } from '@/lib/db';
import { getServerAuth } from '@/lib/auth-server';
import { getDashboardUrlForRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const dbHealth = await checkDatabaseHealth();
  const auth = await getServerAuth();
  const dashboardUrl = auth ? getDashboardUrlForRole(auth.user.role) : '/login';

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans">
      {/* Header */}
      <header className="border-b border-neutral-800 bg-neutral-900/50 backdrop-blur px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded bg-blue-600 flex items-center justify-center font-bold text-white tracking-wider">
              DI
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight leading-none">DI Test</h1>
              <p className="text-xs text-neutral-400 mt-1">Computer-Based Testing Platform</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="px-2.5 py-1 text-xs font-medium rounded-full bg-blue-950/80 text-blue-300 border border-blue-800/60">
              Phase 02 Auth & Isolation
            </span>
            {auth ? (
              <Link
                href={dashboardUrl}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition"
              >
                Go to Dashboard ({auth.user.role})
              </Link>
            ) : (
              <Link
                href="/login"
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition"
              >
                Sign In &rarr;
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto p-6 md:p-10 space-y-8">
        {/* Welcome Hero */}
        <section className="space-y-3">
          <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-white">
            Authentication & Multi-Institution Tenancy
          </h2>
          <p className="text-neutral-400 text-sm md:text-base max-w-3xl leading-relaxed">
            Phase 02 implements server-side authenticated sessions and multi-tenant isolation across
            educational institutions. Authorisation is enforced strictly on the server layer for the three
            core roles: <span className="text-amber-300 font-medium">ADMIN</span>,{' '}
            <span className="text-indigo-300 font-medium">TEACHER</span>, and{' '}
            <span className="text-emerald-300 font-medium">STUDENT</span>.
          </p>
          <div className="pt-2 flex flex-wrap gap-3">
            <Link
              href="/login"
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs transition"
            >
              Access Login Portal &rarr;
            </Link>
            <a
              href="/api/health"
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-800 font-medium text-xs transition"
            >
              API Health Check
            </a>
          </div>
        </section>

        {/* Status Cards */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Database Connectivity */}
          <div className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-neutral-300 uppercase tracking-wider">
                PostgreSQL Connectivity
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                  dbHealth.healthy
                    ? 'bg-emerald-950 text-emerald-300 border border-emerald-800/80'
                    : 'bg-rose-950 text-rose-300 border border-rose-800/80'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    dbHealth.healthy ? 'bg-emerald-400' : 'bg-rose-400 animate-pulse'
                  }`}
                />
                {dbHealth.healthy ? 'Connected' : 'Disconnected'}
              </span>
            </div>

            <div className="space-y-2 text-xs font-mono bg-neutral-950/70 p-3.5 rounded border border-neutral-800/80">
              <div className="flex justify-between text-neutral-400">
                <span>Query:</span>
                <span className="text-neutral-200">{dbHealth.query}</span>
              </div>
              {dbHealth.healthy ? (
                <>
                  <div className="flex justify-between text-neutral-400">
                    <span>Result:</span>
                    <span className="text-emerald-400 font-bold">{dbHealth.result}</span>
                  </div>
                  {typeof dbHealth.latencyMs === 'number' && (
                    <div className="flex justify-between text-neutral-400">
                      <span>Latency:</span>
                      <span className="text-neutral-300">{dbHealth.latencyMs} ms</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="mt-2 text-rose-400">
                  <span className="text-neutral-400 block mb-1">Error:</span>
                  <p className="leading-relaxed">{dbHealth.error}</p>
                </div>
              )}
            </div>

            <div className="text-xs text-neutral-400">
              Tables: <code className="text-neutral-300">institutions</code>,{' '}
              <code className="text-neutral-300">users</code>,{' '}
              <code className="text-neutral-300">sessions</code>
            </div>
          </div>

          {/* Current Session / Auth Status */}
          <div className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-neutral-300 uppercase tracking-wider">
                Authentication Status
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                  auth
                    ? 'bg-blue-950 text-blue-300 border border-blue-800/80'
                    : 'bg-neutral-800 text-neutral-400 border border-neutral-700'
                }`}
              >
                {auth ? 'Authenticated' : 'Guest (Unauthenticated)'}
              </span>
            </div>

            <div className="space-y-2 text-xs font-mono bg-neutral-950/70 p-3.5 rounded border border-neutral-800/80">
              {auth ? (
                <>
                  <div className="flex justify-between text-neutral-400">
                    <span>User:</span>
                    <span className="text-neutral-200">{auth.user.name}</span>
                  </div>
                  <div className="flex justify-between text-neutral-400">
                    <span>Role:</span>
                    <span className="text-emerald-400 font-bold">{auth.user.role}</span>
                  </div>
                  <div className="flex justify-between text-neutral-400">
                    <span>Institution:</span>
                    <span className="text-neutral-300">{auth.institution.name}</span>
                  </div>
                </>
              ) : (
                <div className="text-neutral-400 leading-relaxed font-sans text-xs">
                  No active server session. Sign in with one of the preconfigured test accounts on the login page.
                </div>
              )}
            </div>

            <div className="text-xs text-neutral-400">
              Role & tenant isolation strictly enforced on all server routes.
            </div>
          </div>
        </section>

        {/* Phase Scope Boundary Notice */}
        <section className="rounded-lg border border-amber-900/30 bg-amber-950/10 p-4 text-xs text-amber-300/90 leading-relaxed">
          <p className="font-semibold text-amber-200 mb-1">Phase 02 Active &bull; Phase Boundary Enforced</p>
          Exam authoring, question banks, CBT test interface, and face verification are explicitly deferred to
          Phase 03 and beyond per <code className="text-amber-200">ROADMAP.md</code>.
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-neutral-800 py-4 px-6 text-center text-xs text-neutral-400">
        DI Test CBT Platform &bull; Phase 02 Multi-Tenant Auth & Isolation
      </footer>
    </div>
  );
}
