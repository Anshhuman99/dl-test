import { checkDatabaseHealth } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const dbHealth = await checkDatabaseHealth();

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
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 text-xs font-medium rounded-full bg-blue-950/80 text-blue-300 border border-blue-800/60">
              Phase 01 Foundation
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto p-6 md:p-10 space-y-8">
        {/* Welcome Hero */}
        <section className="space-y-2">
          <h2 className="text-2xl md:text-3xl font-bold tracking-tight">
            Development Foundation
          </h2>
          <p className="text-neutral-400 text-sm md:text-base max-w-2xl">
            This minimal application shell verifies that the Next.js App Router, TypeScript compilation,
            PostgreSQL connectivity layer, and automated testing suite are operational.
          </p>
        </section>

        {/* System & Database Status Card */}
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
              Credentials are loaded securely via environment variables without exposure.
            </div>
          </div>

          {/* Application Environment */}
          <div className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-neutral-300 uppercase tracking-wider">
                Application Environment
              </h3>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-neutral-800 text-neutral-300 border border-neutral-700">
                {process.env.NODE_ENV || 'development'}
              </span>
            </div>

            <div className="space-y-2 text-xs font-mono bg-neutral-950/70 p-3.5 rounded border border-neutral-800/80">
              <div className="flex justify-between text-neutral-400">
                <span>Framework:</span>
                <span className="text-neutral-200">Next.js 16 (App Router)</span>
              </div>
              <div className="flex justify-between text-neutral-400">
                <span>Language:</span>
                <span className="text-neutral-200">TypeScript (Strict)</span>
              </div>
              <div className="flex justify-between text-neutral-400">
                <span>Health Endpoint:</span>
                <a
                  href="/api/health"
                  className="text-blue-400 hover:underline inline-flex items-center gap-1"
                  target="_blank"
                  rel="noreferrer"
                >
                  /api/health
                </a>
              </div>
            </div>

            <div className="text-xs text-neutral-400">
              Automated tests verify application and health check stability before builds.
            </div>
          </div>
        </section>

        {/* Phase Scope Boundary Notice */}
        <section className="rounded-lg border border-amber-900/30 bg-amber-950/10 p-4 text-xs text-amber-300/90 leading-relaxed">
          <p className="font-semibold text-amber-200 mb-1">Phase 01 Scope Boundary Active</p>
          Product features including authentication, exam authoring, candidate management, and proctoring
          are strictly deferred to subsequent phases per <code className="text-amber-200">specs/</code> and{' '}
          <code className="text-amber-200">ROADMAP.md</code>.
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-neutral-800 py-4 px-6 text-center text-xs text-neutral-400">
        DI Test CBT Platform &bull; Phase 01 Foundation Skeleton
      </footer>
    </div>
  );
}
