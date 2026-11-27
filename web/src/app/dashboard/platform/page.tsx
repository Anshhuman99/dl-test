import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DashboardHeader } from '@/components/DashboardHeader';
import { requireServerRole } from '@/lib/auth-server';
import { isPlatformOperator, listPlatformInstitutions } from '@/lib/platform-institutions';
import { InstitutionForm } from './InstitutionForm';

export const dynamic = 'force-dynamic';

export default async function PlatformDashboard() {
  const auth = await requireServerRole(['ADMIN']);
  if (!(await isPlatformOperator(auth.user.id))) notFound();
  const institutions = await listPlatformInstitutions();

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <DashboardHeader user={auth.user} institution={auth.institution} />
      <main className="mx-auto max-w-6xl space-y-6 p-6 md:p-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-bold text-white">Colleges and institutions</h2>
          <Link className="text-sm text-blue-400 hover:underline" href="/dashboard/admin">Your college dashboard</Link>
        </div>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-5">
            <h3 className="text-lg font-semibold">Institution directory</h3>
            <ul className="mt-3 divide-y divide-neutral-800">
              {institutions.map((institution) => (
                <li key={institution.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                  <span className="break-all font-medium">{institution.name}</span>
                  <span className="break-all text-sm text-neutral-400">{institution.slug}</span>
                </li>
              ))}
            </ul>
          </section>
          <InstitutionForm />
        </div>
      </main>
    </div>
  );
}
