import { LogoutButton } from './LogoutButton';
import { SafeUser, InstitutionSummary } from '@/lib/auth';

export function DashboardHeader({
  user,
  institution,
}: {
  user: SafeUser;
  institution: InstitutionSummary;
}) {
  const getRoleBadge = (role: string) => {
    switch (role) {
      case 'ADMIN':
        return 'bg-amber-950/80 text-amber-300 border-amber-800/80';
      case 'TEACHER':
        return 'bg-indigo-950/80 text-indigo-300 border-indigo-800/80';
      case 'STUDENT':
        return 'bg-emerald-950/80 text-emerald-300 border-emerald-800/80';
      default:
        return 'bg-neutral-800 text-neutral-300 border-neutral-700';
    }
  };

  return (
    <header className="border-b border-neutral-800 bg-neutral-900/50 backdrop-blur px-6 py-4">
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded bg-blue-600 flex items-center justify-center font-bold text-white tracking-wider">
            DI
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-white">DI Test</h1>
              <span className="text-xs px-2 py-0.5 rounded bg-neutral-800 text-neutral-300 border border-neutral-700">
                {institution.name}
              </span>
            </div>
            <p className="text-xs text-neutral-400">Multi-Tenant CBT Platform</p>
          </div>
        </div>

        <div className="flex items-center gap-4 w-full sm:w-auto justify-between sm:justify-end">
          <div className="text-right">
            <div className="text-sm font-medium text-neutral-200">{user.name}</div>
            <div className="flex items-center justify-end gap-2 mt-0.5">
              <span
                className={`px-2 py-0.5 text-xs font-semibold rounded border ${getRoleBadge(
                  user.role
                )}`}
              >
                {user.role}
              </span>
              <span className="text-xs text-neutral-500">{user.email}</span>
            </div>
          </div>
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
