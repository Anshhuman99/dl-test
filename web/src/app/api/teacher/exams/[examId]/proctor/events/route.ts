import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getDatabasePool } from '@/lib/db';
import { isProctoringFeatureEnabled } from '@/lib/proctoring-config';

type Context = { params: Promise<{ examId: string }> };
const noStore = { 'Cache-Control': 'no-store' };

async function authorize(request: NextRequest, { params }: Context) {
  const auth = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  if (!isProctoringFeatureEnabled()) return new NextResponse(null, { status: 403, headers: noStore });

  const { examId } = await params;
  const institutionId = auth.auth.user.institutionId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(examId)) {
    return new NextResponse(null, { status: 404, headers: noStore });
  }

  const { rowCount } = await getDatabasePool().query(
    'SELECT 1 FROM exams WHERE id = $1 AND institution_id = $2', [examId, institutionId]
  );
  if (!rowCount) return new NextResponse(null, { status: 404, headers: noStore });
  return { examId, institutionId };
}

export async function HEAD(request: NextRequest, context: Context) {
  const access = await authorize(request, context);
  if (access instanceof NextResponse) return access;
  return new NextResponse(null, {
    status: 204,
    headers: { ...noStore, 'X-DI-Institution': access.institutionId },
  });
}

export async function GET(request: NextRequest, context: Context) {
  const access = await authorize(request, context);
  if (access instanceof NextResponse) return access;

  const { rows: events } = await getDatabasePool().query(
    `SELECT e.id, e.attempt_id AS "attemptId", e.event_type AS "eventType",
            e.severity, e.duration_ms AS "durationMs", e.server_created_at AS "serverCreatedAt",
            COALESCE(e.metadata->'isRecovery' = 'true'::jsonb, false) AS recovered,
            evidence.event_id AS "evidenceId", e.metadata->>'evidenceChangedAt' AS "evidenceChangedAt"
       FROM exam_attempts a
       JOIN proctoring_events e ON e.attempt_id = a.id AND e.institution_id = a.institution_id
       LEFT JOIN proctoring_evidence evidence ON evidence.event_id = e.id AND evidence.institution_id = e.institution_id
      WHERE a.exam_id = $1 AND a.institution_id = $2
      ORDER BY e.server_created_at DESC, e.id DESC
      LIMIT 100`,
    [access.examId, access.institutionId]
  );
  return NextResponse.json({ events }, { headers: noStore });
}
