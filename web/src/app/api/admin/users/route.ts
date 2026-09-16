import { NextResponse } from 'next/server';
import { requireRole, ROLES, Role } from '@/lib/auth';
import { getDatabasePool } from '@/lib/db';
import { hashPassword } from '@/lib/password';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  // AT-03: Only ADMIN can access
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  const pool = getDatabasePool();

  // Institution isolation: Only return users for authenticated admin's institution
  const result = await pool.query(
    `SELECT 
       id, 
       institution_id, 
       email, 
       name, 
       role, 
       created_at
     FROM users
     WHERE institution_id = $1
     ORDER BY role ASC, name ASC`,
    [auth.user.institutionId]
  );

  const users = result.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    email: row.email,
    name: row.name,
    role: row.role as Role,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  return NextResponse.json(
    {
      users,
      institution: auth.institution,
      count: users.length,
    },
    { status: 200 }
  );
}

export async function POST(request: Request) {
  // AT-03: Only ADMIN can create users
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const body = await request.json();
    const { email, name, password, role } = body;

    // Validation
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      return NextResponse.json(
        { error: 'Validation Error: Valid email is required' },
        { status: 400 }
      );
    }

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json(
        { error: 'Validation Error: User name is required' },
        { status: 400 }
      );
    }

    if (!password || typeof password !== 'string' || password.length < 8) {
      return NextResponse.json(
        { error: 'Validation Error: Password must be at least 8 characters long' },
        { status: 400 }
      );
    }

    if (!role || !ROLES.includes(role as Role)) {
      return NextResponse.json(
        { error: `Validation Error: Role must be one of ${ROLES.join(', ')}` },
        { status: 400 }
      );
    }

    const normalizedEmail = email.trim().toLowerCase();
    const pool = getDatabasePool();

    // Check email uniqueness
    const existing = await pool.query(
      `SELECT id FROM users WHERE LOWER(email) = $1`,
      [normalizedEmail]
    );

    if (existing.rows.length > 0) {
      return NextResponse.json(
        { error: 'A user with this email address already exists' },
        { status: 409 }
      );
    }

    const passwordHash = await hashPassword(password);

    // SECURITY: The server strictly enforces the institution_id from the authenticated admin.
    // Client-provided institution_id is explicitly disregarded.
    const insertResult = await pool.query(
      `INSERT INTO users (institution_id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, institution_id, email, name, role, created_at`,
      [auth.user.institutionId, normalizedEmail, name.trim(), passwordHash, role]
    );

    const created = insertResult.rows[0];

    return NextResponse.json(
      {
        success: true,
        user: {
          id: created.id,
          institutionId: created.institution_id,
          email: created.email,
          name: created.name,
          role: created.role,
          createdAt: new Date(created.created_at).toISOString(),
        },
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to create user' },
      { status: 500 }
    );
  }
}
