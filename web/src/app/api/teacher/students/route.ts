import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getDatabasePool } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  // AT-02: Only TEACHER or ADMIN roles can access this endpoint
  const { auth, errorResponse } = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  const pool = getDatabasePool();

  // Multi-Institution Isolation: Scope query strictly to the authenticated user's institution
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
       AND role = 'STUDENT'
     ORDER BY name ASC`,
    [auth.user.institutionId]
  );

  const students = result.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  return NextResponse.json(
    {
      students,
      institution: auth.institution,
      count: students.length,
    },
    { status: 200 }
  );
}
