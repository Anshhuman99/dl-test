import { NextRequest, NextResponse } from 'next/server';
import { getDatabasePool } from '@/lib/db';
import { authenticateRequest } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ examId: string }> }
) {
  try {
    const auth = await authenticateRequest(req);
    if (!auth || (auth.user.role !== 'TEACHER' && auth.user.role !== 'ADMIN')) {
      return NextResponse.json({ error: 'Unauthorized: Teacher role required' }, { status: 403 });
    }

    const { examId } = await context.params;
    const pool = getDatabasePool();

    // Verify exam ownership within institution
    const examRes = await pool.query(
      `SELECT id, title, duration_minutes, total_marks FROM exams WHERE id = $1 AND institution_id = $2`,
      [examId, auth.user.institutionId]
    );

    if (examRes.rows.length === 0) {
      return NextResponse.json({ error: 'Exam not found' }, { status: 404 });
    }
    const exam = examRes.rows[0];

    // Query roster with attempt details, workstation mappings, and incident counts
    const rosterRes = await pool.query(
      `SELECT 
         u.id AS student_id,
         u.name AS student_name,
         u.email AS student_email,
         u.department,
         u.batch,
         lw.station_code,
         ea.status AS allocation_status,
         att.id AS attempt_id,
         att.status AS attempt_status,
         att.started_at,
         att.expires_at,
         att.submitted_at,
         att.integrity_score,
         att.is_paused,
         att.is_locked_out,
         att.lockout_reason,
         att.last_heartbeat_at,
         att.current_question_index,
         att.extra_time_minutes,
         COUNT(DISTINCT sa.id) AS answered_count,
         COUNT(DISTINCT ae.id) AS incident_count
       FROM exam_allocations ea
       JOIN users u ON u.id = ea.student_id AND u.institution_id = ea.institution_id
       LEFT JOIN lab_workstations lw ON lw.id = ea.workstation_id
       LEFT JOIN exam_attempts att ON att.exam_id = ea.exam_id AND att.student_id = ea.student_id
       LEFT JOIN student_answers sa ON sa.attempt_id = att.id
       LEFT JOIN exam_audit_events ae ON ae.attempt_id = att.id
       WHERE ea.exam_id = $1 AND ea.institution_id = $2
       GROUP BY u.id, u.name, u.email, u.department, u.batch, lw.station_code, ea.status,
                att.id, att.status, att.started_at, att.expires_at, att.submitted_at,
                att.integrity_score, att.is_paused, att.is_locked_out, att.lockout_reason,
                att.last_heartbeat_at, att.current_question_index, att.extra_time_minutes
       ORDER BY lw.station_code ASC NULLS LAST, u.name ASC`,
      [examId, auth.user.institutionId]
    );

    const now = Date.now();
    const candidates = rosterRes.rows.map((row) => {
      let state = row.attempt_status || row.allocation_status || 'ALLOCATED';
      if (row.is_locked_out) state = 'LOCKED_OUT';
      else if (row.is_paused) state = 'PAUSED';

      // Determine heartbeat connection health
      const lastHb = row.last_heartbeat_at ? new Date(row.last_heartbeat_at).getTime() : 0;
      const isConnected = state === 'IN_PROGRESS' ? now - lastHb < 45000 : false;

      // Calculate remaining time
      let remainingSeconds = 0;
      if (row.expires_at && state === 'IN_PROGRESS') {
        remainingSeconds = Math.max(0, Math.round((new Date(row.expires_at).getTime() - now) / 1000));
      }

      return {
        studentId: row.student_id,
        studentName: row.student_name,
        studentEmail: row.student_email,
        department: row.department,
        batch: row.batch,
        stationCode: row.station_code || 'UNASSIGNED',
        status: state,
        attemptId: row.attempt_id || null,
        currentQuestionIndex: row.current_question_index ?? 0,
        answeredCount: Number(row.answered_count || 0),
        integrityScore: Number(row.integrity_score ?? 100.0),
        incidentCount: Number(row.incident_count || 0),
        isPaused: Boolean(row.is_paused),
        isLockedOut: Boolean(row.is_locked_out),
        lockoutReason: row.lockout_reason || null,
        extraTimeMinutes: Number(row.extra_time_minutes || 0),
        remainingSeconds,
        connectionState: isConnected ? 'CONNECTED' : (state === 'IN_PROGRESS' ? 'DISCONNECTED' : 'IDLE'),
      };
    });

    return NextResponse.json({
      exam: {
        id: exam.id,
        title: exam.title,
        durationMinutes: exam.duration_minutes,
        totalCandidates: candidates.length,
      },
      telemetry: {
        activeCount: candidates.filter((c) => c.status === 'IN_PROGRESS').length,
        submittedCount: candidates.filter((c) => c.status === 'SUBMITTED').length,
        pausedCount: candidates.filter((c) => c.status === 'PAUSED').length,
        lockedOutCount: candidates.filter((c) => c.status === 'LOCKED_OUT').length,
      },
      candidates,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Telemetry lookup failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
