import { getDatabasePool } from './db';
import { ServiceError } from './cbt-service';
import type {
  ExamAuditEvent,
  AttemptSecuritySummary,
  SecurityEventType,
  SecuritySeverity,
} from './exam-types';

export function calculateSeverity(eventType: SecurityEventType): SecuritySeverity {
  switch (eventType) {
    case 'FULLSCREEN_EXIT':
    case 'PROCTOR_FLAG':
      return 'CRITICAL';
    case 'TAB_BLUR':
    case 'CLIPBOARD_COPY':
    case 'CLIPBOARD_PASTE':
    case 'CONTEXT_MENU':
    case 'RESTRICTED_KEY':
    case 'SUSPICIOUS_NAVIGATION':
      return 'WARNING';
    case 'NETWORK_DISCONNECT':
    case 'NETWORK_RECONNECT':
    case 'HEARTBEAT':
    default:
      return 'INFO';
  }
}

/**
 * Persist a security audit event for an ongoing examination attempt.
 */
export async function recordSecurityEvent(
  attemptId: string,
  institutionId: string,
  userId: string,
  eventType: SecurityEventType,
  severity?: SecuritySeverity,
  details: Record<string, unknown> = {},
  ipAddress?: string | null,
  userAgent?: string | null
): Promise<{ eventId: string; integrityScore: number; violationCount: number; isDisqualified: boolean }> {
  const pool = getDatabasePool();

  // 1. Verify attempt ownership & status
  const attemptRes = await pool.query(
    `
    SELECT ea.id, ea.exam_id, ea.status, ea.integrity_score, e.max_violations
    FROM exam_attempts ea
    JOIN exams e ON e.id = ea.exam_id
    WHERE ea.id = $1 AND ea.institution_id = $2 AND ea.student_id = $3
  `,
    [attemptId, institutionId, userId]
  );

  if (attemptRes.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const attempt = attemptRes.rows[0];

  if (attempt.status !== 'IN_PROGRESS') {
    throw new ServiceError('Security events can only be logged for active attempts.', 400);
  }

  const effectiveSeverity = severity || calculateSeverity(eventType);

  // 2. Insert event
  const insertRes = await pool.query(
    `
    INSERT INTO exam_audit_events (
      institution_id, exam_id, attempt_id, user_id, event_type, severity,
      details, ip_address, user_agent, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
    RETURNING id;
  `,
    [
      institutionId,
      attempt.exam_id,
      attemptId,
      userId,
      eventType,
      effectiveSeverity,
      JSON.stringify(details),
      ipAddress || null,
      userAgent || null,
    ]
  );

  const eventId = insertRes.rows[0].id;

  // 3. Recalculate integrity score and violation counts
  const countsRes = await pool.query(
    `
    SELECT 
      COUNT(*) FILTER (WHERE severity = 'CRITICAL') AS critical_count,
      COUNT(*) FILTER (WHERE severity = 'WARNING') AS warning_count,
      COUNT(*) FILTER (WHERE severity IN ('WARNING', 'CRITICAL')) AS total_violations
    FROM exam_audit_events
    WHERE attempt_id = $1
  `,
    [attemptId]
  );

  const critCount = Number(countsRes.rows[0].critical_count || 0);
  const warnCount = Number(countsRes.rows[0].warning_count || 0);
  const totalViolations = Number(countsRes.rows[0].total_violations || 0);

  // Score algorithm: 100 - (CRITICAL * 15) - (WARNING * 5)
  const calculatedScore = Math.max(0, 100 - critCount * 15 - warnCount * 5);

  // Check if max violations threshold exceeded
  const maxViolations = Number(attempt.max_violations || 5);
  const shouldDisqualify = totalViolations >= maxViolations && maxViolations > 0;

  // Update attempt integrity score
  const { rows: [updatedAttempt] } = await pool.query(
    `
    UPDATE exam_attempts
    SET 
      integrity_score = $1,
      is_disqualified = CASE WHEN $2 = TRUE THEN TRUE ELSE is_disqualified END,
      disqualification_reason = CASE 
        WHEN $2 = TRUE AND disqualification_reason IS NULL 
        THEN 'Automated disqualification: exceeded maximum permitted security violations'
        ELSE disqualification_reason 
      END,
      updated_at = NOW()
    WHERE id = $3
    RETURNING is_disqualified
  `,
    [calculatedScore, shouldDisqualify, attemptId]
  );

  return {
    eventId,
    integrityScore: calculatedScore,
    violationCount: totalViolations,
    isDisqualified: Boolean(updatedAttempt?.is_disqualified),
  };
}

/**
 * Retrieve security event audit trail and threat score for an attempt.
 */
export async function getAttemptSecuritySummary(
  attemptId: string,
  institutionId: string
): Promise<AttemptSecuritySummary> {
  const pool = getDatabasePool();

  const attemptRes = await pool.query(
    `
    SELECT 
      ea.id, ea.student_id, ea.integrity_score, ea.is_disqualified,
      ea.disqualification_reason, u.name AS student_name
    FROM exam_attempts ea
    JOIN users u ON u.id = ea.student_id
    WHERE ea.id = $1 AND ea.institution_id = $2
  `,
    [attemptId, institutionId]
  );

  if (attemptRes.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const attempt = attemptRes.rows[0];

  const eventsRes = await pool.query(
    `
    SELECT 
      id, institution_id, exam_id, attempt_id, user_id, event_type,
      severity, details, ip_address, user_agent, created_at
    FROM exam_audit_events
    WHERE attempt_id = $1 AND institution_id = $2
    ORDER BY created_at DESC
  `,
    [attemptId, institutionId]
  );

  const events: ExamAuditEvent[] = eventsRes.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    examId: row.exam_id,
    attemptId: row.attempt_id,
    userId: row.user_id,
    eventType: row.event_type as SecurityEventType,
    severity: row.severity as SecuritySeverity,
    details: row.details || {},
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  const warningCount = events.filter((e) => e.severity === 'WARNING').length;
  const criticalCount = events.filter((e) => e.severity === 'CRITICAL').length;

  return {
    attemptId: attempt.id,
    studentId: attempt.student_id,
    studentName: attempt.student_name,
    integrityScore: Number(attempt.integrity_score ?? 100),
    isDisqualified: attempt.is_disqualified,
    disqualificationReason: attempt.disqualification_reason,
    totalEvents: events.length,
    warningCount,
    criticalCount,
    events,
  };
}

/**
 * Retrieve aggregated security incident summary for an examination.
 */
export async function getExamSecurityOverview(
  examId: string,
  institutionId: string
): Promise<{
  examId: string;
  totalEvents: number;
  criticalCount: number;
  warningCount: number;
  highRiskCount: number;
  attempts: {
    attemptId: string;
    studentName: string;
    studentEmail: string;
    integrityScore: number;
    violationCount: number;
    isDisqualified: boolean;
  }[];
}> {
  const pool = getDatabasePool();

  const examCheck = await pool.query(
    `SELECT id FROM exams WHERE id = $1 AND institution_id = $2`,
    [examId, institutionId]
  );

  if (examCheck.rows.length === 0) {
    throw new ServiceError('Exam not found.', 404);
  }

  const overviewRes = await pool.query(
    `
    SELECT 
      ea.id AS attempt_id,
      u.name AS student_name,
      u.email AS student_email,
      ea.integrity_score,
      ea.is_disqualified,
      COUNT(eae.id) FILTER (WHERE eae.severity IN ('WARNING', 'CRITICAL')) AS violation_count
    FROM exam_attempts ea
    JOIN users u ON u.id = ea.student_id
    LEFT JOIN exam_audit_events eae ON eae.attempt_id = ea.id
    WHERE ea.exam_id = $1 AND ea.institution_id = $2
    GROUP BY ea.id, u.name, u.email
    ORDER BY ea.integrity_score ASC
  `,
    [examId, institutionId]
  );

  const eventCountsRes = await pool.query(
    `
    SELECT 
      COUNT(*) AS total_events,
      COUNT(*) FILTER (WHERE severity = 'CRITICAL') AS critical_count,
      COUNT(*) FILTER (WHERE severity = 'WARNING') AS warning_count
    FROM exam_audit_events
    WHERE exam_id = $1 AND institution_id = $2
  `,
    [examId, institutionId]
  );

  const stats = eventCountsRes.rows[0];
  const attempts = overviewRes.rows.map((row) => ({
    attemptId: row.attempt_id,
    studentName: row.student_name,
    studentEmail: row.student_email,
    integrityScore: Number(row.integrity_score ?? 100),
    violationCount: Number(row.violation_count || 0),
    isDisqualified: Boolean(row.is_disqualified),
  }));

  const highRiskCount = attempts.filter((a) => a.integrityScore < 70).length;

  return {
    examId,
    totalEvents: Number(stats.total_events || 0),
    criticalCount: Number(stats.critical_count || 0),
    warningCount: Number(stats.warning_count || 0),
    highRiskCount,
    attempts,
  };
}
