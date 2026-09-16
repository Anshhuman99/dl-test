import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { getDatabasePool } from '@/lib/db';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  const { auth, errorResponse } = await requireAuth(request);
  if (errorResponse) {
    return errorResponse;
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Student ID is required' }, { status: 400 });
  }

  const pool = getDatabasePool();

  // Fetch the student record
  const result = await pool.query(
    `SELECT 
       id, 
       institution_id, 
       email, 
       name, 
       role, 
       created_at
     FROM users
     WHERE id = $1 AND role = 'STUDENT'`,
    [id]
  );

  if (result.rows.length === 0) {
    return NextResponse.json({ error: 'Student not found' }, { status: 404 });
  }

  const studentRow = result.rows[0];

  // Multi-Institution Isolation Check (AT-04, AT-05):
  // If the student belongs to a different institution, deny request with 404
  // to avoid leaking existence of resources across institution boundaries.
  if (studentRow.institution_id !== auth.user.institutionId) {
    return NextResponse.json(
      { error: 'Student not found' },
      { status: 404 }
    );
  }

  // Student role restriction: Students can ONLY access their own record
  if (auth.user.role === 'STUDENT' && auth.user.id !== studentRow.id) {
    return NextResponse.json(
      { error: 'Forbidden: Students are not permitted to access other student records' },
      { status: 403 }
    );
  }

  return NextResponse.json(
    {
      student: {
        id: studentRow.id,
        institutionId: studentRow.institution_id,
        email: studentRow.email,
        name: studentRow.name,
        role: studentRow.role,
        createdAt: new Date(studentRow.created_at).toISOString(),
      },
      institution: auth.institution,
    },
    { status: 200 }
  );
}

export async function PATCH(request: Request, context: RouteContext) {
  const { auth, errorResponse } = await requireAuth(request);
  if (errorResponse) {
    return errorResponse;
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Student ID is required' }, { status: 400 });
  }

  const pool = getDatabasePool();

  const check = await pool.query(
    `SELECT id, institution_id, email, name, role FROM users WHERE id = $1 AND role = 'STUDENT'`,
    [id]
  );

  if (check.rows.length === 0) {
    return NextResponse.json({ error: 'Student not found' }, { status: 404 });
  }

  const studentRow = check.rows[0];

  // Tenancy isolation (AT-04, AT-05):
  // Deny cross-institution modifications completely
  if (studentRow.institution_id !== auth.user.institutionId) {
    return NextResponse.json(
      { error: 'Student not found' },
      { status: 404 }
    );
  }

  // Authorisation check:
  // STUDENT can only update their own record; TEACHER or ADMIN can update students in their institution
  if (auth.user.role === 'STUDENT' && auth.user.id !== studentRow.id) {
    return NextResponse.json(
      { error: 'Forbidden: You cannot modify other student records' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();

    // Security check: AT-07 Role Manipulation
    // Reject any attempt to change role or institution_id
    if (body.role !== undefined && body.role !== studentRow.role) {
      return NextResponse.json(
        { error: 'Forbidden: Role manipulation or privilege escalation is strictly prohibited' },
        { status: 403 }
      );
    }

    if (body.institution_id !== undefined && body.institution_id !== studentRow.institution_id) {
      return NextResponse.json(
        { error: 'Forbidden: Tenant reassignment is strictly prohibited' },
        { status: 403 }
      );
    }

    // Only allow updating safe fields like name
    const newName = typeof body.name === 'string' && body.name.trim().length > 0 ? body.name.trim() : studentRow.name;

    const updateRes = await pool.query(
      `UPDATE users
       SET name = $1, updated_at = NOW()
       WHERE id = $2 AND institution_id = $3
       RETURNING id, institution_id, email, name, role, created_at, updated_at`,
      [newName, id, auth.user.institutionId]
    );

    const updated = updateRes.rows[0];

    return NextResponse.json(
      {
        success: true,
        student: {
          id: updated.id,
          institutionId: updated.institution_id,
          email: updated.email,
          name: updated.name,
          role: updated.role,
          createdAt: new Date(updated.created_at).toISOString(),
          updatedAt: new Date(updated.updated_at).toISOString(),
        },
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to update student' },
      { status: 500 }
    );
  }
}
