import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { Pool } from 'pg';
import { getDatabasePool } from './db';

export type Role = 'ADMIN' | 'TEACHER' | 'STUDENT';

export const ROLES: Role[] = ['ADMIN', 'TEACHER', 'STUDENT'];
export const SESSION_COOKIE_NAME = 'di_session';
export const SESSION_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours

function sessionKey(token: string): string | null {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return `sha256:${crypto.createHash('sha256').update(token, 'utf8').digest('hex')}`;
}

export interface SafeUser {
  id: string;
  institutionId: string;
  email: string;
  name: string;
  role: Role;
  status?: string;
  department?: string | null;
  batch?: string | null;
  createdAt: string;
}

export interface InstitutionSummary {
  id: string;
  name: string;
  slug: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface AuthContext {
  user: SafeUser;
  session: SessionRecord;
  institution: InstitutionSummary;
}

/**
 * Creates a new cryptographically secure session in the database.
 */
export async function createSession(userId: string, poolOverride?: Pool): Promise<string> {
  const pool = poolOverride || getDatabasePool();
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  await pool.query(
    `INSERT INTO sessions (id, user_id, expires_at)
     VALUES ($1, $2, $3)`,
    [sessionKey(token), userId, expiresAt.toISOString()]
  );

  return token;
}

/**
 * Revokes an existing session in the database.
 */
export async function revokeSession(token: string, poolOverride?: Pool): Promise<boolean> {
  if (!token || typeof token !== 'string') return false;
  const key = sessionKey(token);
  if (!key) return false;
  const pool = poolOverride || getDatabasePool();

  const res = await pool.query(
    `UPDATE sessions
     SET revoked_at = NOW()
     WHERE id IN ($1, $2) AND revoked_at IS NULL`,
    [key, token]
  );

  return (res.rowCount ?? 0) > 0;
}

/**
 * Validates a session token, returning user and institution details if valid.
 */
export async function validateSession(
  token: string,
  poolOverride?: Pool
): Promise<AuthContext | null> {
  if (!token || typeof token !== 'string') {
    return null;
  }

  const key = sessionKey(token);
  if (!key) return null;

  const pool = poolOverride || getDatabasePool();

  const res = await pool.query(
    `SELECT 
       s.id AS session_id,
       s.user_id,
       s.expires_at,
       s.revoked_at,
       s.created_at AS session_created_at,
       u.id AS user_id,
       u.institution_id,
       u.email,
       u.name AS user_name,
       u.role,
       u.status,
       u.department,
       u.batch,
       u.created_at AS user_created_at,
       i.id AS institution_id,
       i.name AS institution_name,
       i.slug AS institution_slug
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     JOIN institutions i ON i.id = u.institution_id
     WHERE s.id IN ($1, $2)
       AND s.revoked_at IS NULL
       AND s.expires_at > NOW()`,
    [key, token]
  );

  if (res.rows.length === 0) {
    return null;
  }

  const row = res.rows[0];

  if (row.status === 'SUSPENDED') {
    return null;
  }

  return {
    user: {
      id: row.user_id,
      institutionId: row.institution_id,
      email: row.email,
      name: row.user_name,
      role: row.role as Role,
      status: row.status || 'ACTIVE',
      department: row.department || null,
      batch: row.batch || null,
      createdAt: new Date(row.user_created_at).toISOString(),
    },
    session: {
      id: row.session_id,
      userId: row.user_id,
      expiresAt: new Date(row.expires_at),
      revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
      createdAt: new Date(row.session_created_at),
    },
    institution: {
      id: row.institution_id,
      name: row.institution_name,
      slug: row.institution_slug,
    },
  };
}

/**
 * Parses cookies from header string.
 */
export function parseCookies(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) return {};
  const cookies: Record<string, string> = {};
  const pairs = cookieHeader.split(';');

  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        // A malformed cookie is not a valid credential.
        continue;
      }
    }
  }

  return cookies;
}

/**
 * Extracts session token from either Authorization header ('Bearer <token>')
 * or Cookie header ('di_session=<token>').
 */
export function extractTokenFromRequest(request: Request): string | null {
  // 1. Check Authorization header
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (authHeader) {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      const token = parts[1].trim();
      if (token) return token;
    }
  }

  // 2. Check Cookie header
  const cookieHeader = request.headers.get('Cookie') || request.headers.get('cookie');
  if (cookieHeader) {
    const cookies = parseCookies(cookieHeader);
    if (cookies[SESSION_COOKIE_NAME]) {
      return cookies[SESSION_COOKIE_NAME].trim();
    }
  }

  return null;
}

/**
 * Authenticates an incoming Request.
 */
export async function authenticateRequest(
  request: Request,
  poolOverride?: Pool
): Promise<AuthContext | null> {
  const token = extractTokenFromRequest(request);
  if (!token) return null;
  return validateSession(token, poolOverride);
}

/**
 * Guard that enforces valid authentication.
 */
export async function requireAuth(
  request: Request,
  poolOverride?: Pool
): Promise<{ auth: AuthContext; errorResponse: null } | { auth: null; errorResponse: NextResponse }> {
  if (!isSafeRequestOrigin(request)) {
    return { auth: null, errorResponse: NextResponse.json({ error: 'Cross-origin request rejected' }, { status: 403 }) };
  }
  const auth = await authenticateRequest(request, poolOverride);
  if (!auth) {
    return {
      auth: null,
      errorResponse: NextResponse.json(
        { error: 'Unauthorized: Valid authentication session required' },
        { status: 401 }
      ),
    };
  }

  return { auth, errorResponse: null };
}

/** Reject browser cross-origin state changes, including login and logout CSRF. */
export function isSafeRequestOrigin(request: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) return true;
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite === 'cross-site' || fetchSite === 'same-site') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true; // Non-browser API clients do not necessarily send Origin.
  try {
    const parsed = new URL(origin);
    const host = request.headers.get('host') || new URL(request.url).host;
    return ['http:', 'https:'].includes(parsed.protocol) &&
      (process.env.NODE_ENV !== 'production' || parsed.protocol === 'https:') &&
      parsed.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Guard that enforces valid authentication AND role membership.
 */
export async function requireRole(
  request: Request,
  allowedRoles: Role[],
  poolOverride?: Pool
): Promise<{ auth: AuthContext; errorResponse: null } | { auth: null; errorResponse: NextResponse }> {
  const authCheck = await requireAuth(request, poolOverride);
  if (authCheck.errorResponse) {
    return authCheck;
  }

  if (!allowedRoles.includes(authCheck.auth.user.role)) {
    return {
      auth: null,
      errorResponse: NextResponse.json(
        {
          error: 'Forbidden: Insufficient privileges for this operation',
          requiredRoles: allowedRoles,
          currentRole: authCheck.auth.user.role,
        },
        { status: 403 }
      ),
    };
  }

  return authCheck;
}

/**
 * Helper to set session cookie on a NextResponse.
 */
export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: Math.floor(SESSION_DURATION_MS / 1000),
  });
}

/**
 * Helper to clear session cookie on a NextResponse.
 */
export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

/**
 * Returns default dashboard URL for a given role.
 */
export function getDashboardUrlForRole(role: Role): string {
  switch (role) {
    case 'ADMIN':
      return '/dashboard/admin';
    case 'TEACHER':
      return '/dashboard/teacher';
    case 'STUDENT':
      return '/dashboard/student';
  }
}
