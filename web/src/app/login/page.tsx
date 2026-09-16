'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const handleLogin = async (e?: React.FormEvent, customEmail?: string, customPassword?: string) => {
    if (e) e.preventDefault();
    setError(null);
    setLoading(true);

    const loginEmail = customEmail || email;
    const loginPassword = customPassword || password;

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        setLoading(false);
        return;
      }

      // Route directly to the server-determined dashboard URL
      router.push(data.dashboardUrl || '/dashboard');
      router.refresh();
    } catch {
      setError('A network error occurred. Please try again.');
      setLoading(false);
    }
  };

  const setDemoCredentials = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('Password123!');
    handleLogin(undefined, demoEmail, 'Password123!');
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col justify-center py-12 sm:px-6 lg:px-8 font-sans">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <div className="w-12 h-12 mx-auto rounded-lg bg-blue-600 flex items-center justify-center font-bold text-white text-xl tracking-wider shadow-lg shadow-blue-500/20">
          DI
        </div>
        <h2 className="mt-4 text-2xl font-bold tracking-tight text-white">
          Sign In to DI Test
        </h2>
        <p className="mt-1 text-sm text-neutral-400">
          Phase 02: Multi-Institution Authentication & Tenancy
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4">
        <div className="bg-neutral-900 border border-neutral-800 py-8 px-6 shadow-xl rounded-xl sm:px-10 space-y-6">
          {error && (
            <div className="p-3.5 rounded-lg bg-rose-950/80 border border-rose-800/80 text-rose-300 text-sm flex items-center gap-2">
              <span className="font-semibold">Error:</span> {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-neutral-300 uppercase tracking-wider mb-1.5">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@institution.edu"
                className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-blue-500 text-sm transition"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-300 uppercase tracking-wider mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-blue-500 text-sm transition"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-medium text-sm transition shadow-md shadow-blue-600/30 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading ? 'Authenticating...' : 'Sign In'}
            </button>
          </form>

          {/* Quick Demo Logins for Institution Isolation Verification */}
          <div className="pt-4 border-t border-neutral-800 space-y-3">
            <div className="text-xs font-semibold text-neutral-400 uppercase tracking-wider text-center">
              Quick Test Credentials (Password: Password123!)
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-blue-400">Institution A (Apex Institute):</div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setDemoCredentials('admin_a@apex.edu')}
                  className="px-2 py-1 text-xs rounded bg-neutral-800 hover:bg-neutral-700 text-amber-300 border border-neutral-700 text-center cursor-pointer transition"
                >
                  Admin A
                </button>
                <button
                  type="button"
                  onClick={() => setDemoCredentials('teacher_a@apex.edu')}
                  className="px-2 py-1 text-xs rounded bg-neutral-800 hover:bg-neutral-700 text-indigo-300 border border-neutral-700 text-center cursor-pointer transition"
                >
                  Teacher A
                </button>
                <button
                  type="button"
                  onClick={() => setDemoCredentials('student_a@apex.edu')}
                  className="px-2 py-1 text-xs rounded bg-neutral-800 hover:bg-neutral-700 text-emerald-300 border border-neutral-700 text-center cursor-pointer transition"
                >
                  Student A
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-semibold text-purple-400">Institution B (Beacon Academy):</div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setDemoCredentials('admin_b@beacon.edu')}
                  className="px-2 py-1 text-xs rounded bg-neutral-800 hover:bg-neutral-700 text-amber-300 border border-neutral-700 text-center cursor-pointer transition"
                >
                  Admin B
                </button>
                <button
                  type="button"
                  onClick={() => setDemoCredentials('teacher_b@beacon.edu')}
                  className="px-2 py-1 text-xs rounded bg-neutral-800 hover:bg-neutral-700 text-indigo-300 border border-neutral-700 text-center cursor-pointer transition"
                >
                  Teacher B
                </button>
                <button
                  type="button"
                  onClick={() => setDemoCredentials('student_b@beacon.edu')}
                  className="px-2 py-1 text-xs rounded bg-neutral-800 hover:bg-neutral-700 text-emerald-300 border border-neutral-700 text-center cursor-pointer transition"
                >
                  Student B
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
