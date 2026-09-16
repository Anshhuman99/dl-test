import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { validateSession, SESSION_COOKIE_NAME, AuthContext, Role } from './auth';

/**
 * Retrieves the authenticated session context within Next.js Server Components.
 */
export async function getServerAuth(): Promise<AuthContext | null> {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionToken) {
    return null;
  }

  return validateSession(sessionToken);
}

/**
 * Server-side guard for Server Components requiring authentication.
 * Redirects to /login if unauthenticated.
 */
export async function requireServerAuth(): Promise<AuthContext> {
  const auth = await getServerAuth();
  if (!auth) {
    redirect('/login');
  }
  return auth;
}

/**
 * Server-side guard for Server Components requiring specific role(s).
 */
export async function requireServerRole(allowedRoles: Role[]): Promise<AuthContext> {
  const auth = await requireServerAuth();
  if (!allowedRoles.includes(auth.user.role)) {
    redirect(`/dashboard?unauthorized=true`);
  }
  return auth;
}
