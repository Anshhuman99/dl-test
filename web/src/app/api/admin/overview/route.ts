import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getDatabasePool } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  // AT-03: Only ADMIN can access
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  const pool = getDatabasePool();

  const countsResult = await pool.query(
    `SELECT 
       role, 
       COUNT(*)::int AS count
     FROM users
     WHERE institution_id = $1
     GROUP BY role`,
    [auth.user.institutionId]
  );

  const stats = {
    ADMIN: 0,
    TEACHER: 0,
    STUDENT: 0,
  };

  for (const row of countsResult.rows) {
    if (row.role in stats) {
      stats[row.role as keyof typeof stats] = row.count;
    }
  }

  return NextResponse.json(
    {
      institution: auth.institution,
      stats,
      totalUsers: stats.ADMIN + stats.TEACHER + stats.STUDENT,
    },
    { status: 200 }
  );
}
