import { NextRequest, NextResponse } from 'next/server';
import { getDatabasePool } from '@/lib/db';
import { authenticateRequest } from '@/lib/auth';
import { submitExamAttempt } from '@/lib/cbt-service';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ examId: string }> }
) {
  try {
    const auth = await authenticateRequest(req);
    if (!auth || (auth.user.role !== 'TEACHER' && auth.user.role !== 'ADMIN')) {
      return NextResponse.json({ error: 'Unauthorized: Teacher or Admin role required' }, { status: 403 });
    }

    const { examId } = await context.params;
    const body = await req.json().catch(() => ({}));
    const { action, studentId, minutes, reason } = body;

    if (!action || !studentId) {
      return NextResponse.json({ error: 'action and studentId are required' }, { status: 400 });
    }

    const pool = getDatabasePool();

    // Verify exam and student attempt exist within institution
    const attemptRes = await pool.query(
      `SELECT id, status, is_paused, paused_at, expires_at, extra_time_minutes, is_locked_out
       FROM exam_attempts
       WHERE exam_id = $1 AND student_id = $2 AND institution_id = $3`,
      [examId, studentId, auth.user.institutionId]
    );

    if (attemptRes.rows.length === 0) {
      return NextResponse.json({ error: 'No active or existing attempt found for candidate' }, { status: 404 });
    }

    const attempt = attemptRes.rows[0];
    const attemptId = attempt.id;

    if (action === 'PAUSE_ATTEMPT') {
      if (attempt.status !== 'IN_PROGRESS') {
        return NextResponse.json({ error: 'Can only pause in-progress attempts' }, { status: 400 });
      }
      await pool.query(
        `UPDATE exam_attempts 
         SET is_paused = TRUE, paused_at = NOW() 
         WHERE id = $1`,
        [attemptId]
      );
    } else if (action === 'RESUME_ATTEMPT') {
      if (!attempt.is_paused || !attempt.paused_at) {
        return NextResponse.json({ error: 'Attempt is not currently paused' }, { status: 400 });
      }
      // Calculate duration spent paused and push forward expires_at
      const pausedAt = new Date(attempt.paused_at).getTime();
      const now = Date.now();
      const pausedSec = Math.max(0, Math.round((now - pausedAt) / 1000));

      await pool.query(
        `UPDATE exam_attempts 
         SET is_paused = FALSE, 
             paused_at = NULL, 
             total_paused_seconds = total_paused_seconds + $1,
             expires_at = expires_at + ($1 || ' seconds')::interval
         WHERE id = $2`,
        [pausedSec, attemptId]
      );
    } else if (action === 'EXTEND_TIME') {
      const additionalMins = parseInt(String(minutes || 10), 10);
      if (isNaN(additionalMins) || additionalMins <= 0 || additionalMins > 120) {
        return NextResponse.json({ error: 'Time extension must be between 1 and 120 minutes' }, { status: 400 });
      }

      await pool.query(
        `UPDATE exam_attempts 
         SET extra_time_minutes = extra_time_minutes + $1,
             expires_at = expires_at + ($1 || ' minutes')::interval
         WHERE id = $2`,
        [additionalMins, attemptId]
      );
    } else if (action === 'FORCE_SUBMIT') {
      if (attempt.status === 'SUBMITTED') {
        return NextResponse.json({ error: 'Attempt is already submitted' }, { status: 400 });
      }
      await submitExamAttempt(attemptId, auth.user.institutionId, studentId);
    } else if (action === 'CLEAR_LOCKOUT') {
      await pool.query(
        `UPDATE exam_attempts 
         SET is_locked_out = FALSE, lockout_reason = NULL 
         WHERE id = $1`,
        [attemptId]
      );
    } else {
      return NextResponse.json({ error: `Unknown intervention action: ${action}` }, { status: 400 });
    }

    // Record administrative audit log
    await pool.query(
      `INSERT INTO admin_audit_logs (institution_id, actor_id, action, target_type, target_id, details)
       VALUES ($1, $2, $3, 'EXAM_ATTEMPT', $4, $5)`,
      [
        auth.user.institutionId,
        auth.user.id,
        `INVIGILATOR_${action}`,
        attemptId,
        JSON.stringify({ examId, studentId, reason: reason || 'Invigilator control action', minutes }),
      ]
    );

    // Record exam audit event
    await pool.query(
      `INSERT INTO exam_audit_events (institution_id, exam_id, attempt_id, user_id, event_type, severity, details)
       VALUES ($1, $2, $3, $4, $5, 'INFO', $6)`,
      [
        auth.user.institutionId,
        examId,
        attemptId,
        studentId,
        `INVIGILATOR_${action}`,
        JSON.stringify({ actorId: auth.user.id, reason, minutes }),
      ]
    );

    return NextResponse.json({
      success: true,
      action,
      attemptId,
      studentId,
      message: `Intervention ${action} executed successfully`,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Intervention failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
