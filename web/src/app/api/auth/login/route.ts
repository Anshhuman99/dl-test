import { NextResponse } from 'next/server';
import { getDatabasePool } from '@/lib/db';
import { verifyPassword } from '@/lib/password';
import {
  createSession,
  setSessionCookie,
  getDashboardUrlForRole,
  SafeUser,
  Role,
  isSafeRequestOrigin,
  extractTokenFromRequest,
  revokeSession,
} from '@/lib/auth';
import { checkRateLimit, RateLimitUnavailable, resetRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!isSafeRequestOrigin(request)) return NextResponse.json({ error: 'Cross-origin request rejected' }, { status: 403 });
  try {
    // 1. Rate Limiting Check (10 attempts per minute per IP / client key)
    const clientIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 
                     request.headers.get('x-real-ip') || 
                     '127.0.0.1';
    const rateLimitResult = await checkRateLimit(`login:${clientIp}`, 10, 60000);

    if (!rateLimitResult.allowed) {
      const retryAfterSec = Math.ceil(rateLimitResult.resetMs / 1000);
      return NextResponse.json(
        { error: 'Too many login attempts. Please try again later.' },
        { 
          status: 429,
          headers: {
            'Retry-After': String(retryAfterSec),
            'X-RateLimit-Limit': String(rateLimitResult.limit),
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(retryAfterSec),
          }
        }
      );
    }

    const body = await request.json();
    const { email, password } = body;

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return NextResponse.json(
        { error: 'Invalid credentials: Email and password are required' },
        { status: 400 }
      );
    }

    const normalizedEmail = email.trim().toLowerCase();
    const pool = getDatabasePool();

    const result = await pool.query(
      `SELECT 
         u.id, 
         u.institution_id, 
         u.email, 
         u.name, 
         u.password_hash, 
         u.role, 
         u.status,
         u.created_at,
         i.name AS institution_name,
         i.slug AS institution_slug
       FROM users u
       JOIN institutions i ON i.id = u.institution_id
       WHERE LOWER(u.email) = $1`,
      [normalizedEmail]
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    const userRow = result.rows[0];

    // Check account status if present
    if (userRow.status && userRow.status !== 'ACTIVE') {
      return NextResponse.json(
        { error: 'Account is not active. Please contact administrator.' },
        { status: 403 }
      );
    }

    const passwordValid = await verifyPassword(password, userRow.password_hash);

    if (!passwordValid) {
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    // Reset rate limiter on successful authentication
    await resetRateLimit(`login:${clientIp}`);

    // Create secure server-side session
    const token = await createSession(userRow.id);
    // A successful reauthentication replaces the credential supplied by this client.
    const previousToken = extractTokenFromRequest(request);
    if (previousToken) await revokeSession(previousToken);

    const safeUser: SafeUser = {
      id: userRow.id,
      institutionId: userRow.institution_id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role as Role,
      createdAt: new Date(userRow.created_at).toISOString(),
    };

    const dashboardUrl = getDashboardUrlForRole(safeUser.role);

    const response = NextResponse.json(
      {
        success: true,
        user: safeUser,
        institution: {
          id: userRow.institution_id,
          name: userRow.institution_name,
          slug: userRow.institution_slug,
        },
        dashboardUrl,
      },
      { status: 200 }
    );

    setSessionCookie(response, token);
    return response;
  } catch (error) {
    if (error instanceof RateLimitUnavailable) return error.response();
    return NextResponse.json(
      { error: 'An unexpected authentication error occurred' },
      { status: 500 }
    );
  }
}
