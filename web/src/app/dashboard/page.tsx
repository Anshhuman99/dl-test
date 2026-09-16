import { redirect } from 'next/navigation';
import { requireServerAuth } from '@/lib/auth-server';
import { getDashboardUrlForRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function DashboardRootPage() {
  const auth = await requireServerAuth();
  const targetUrl = getDashboardUrlForRole(auth.user.role);
  redirect(targetUrl);
}
