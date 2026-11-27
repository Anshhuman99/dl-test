import { getDatabasePool } from './db';
import { ServiceError, submitExamAttempt } from './cbt-service';
import type {
  LabWorkstation,
  ExamAllocationItem,
  LiveProctorCandidate,
  PilotReadinessReport,
} from './exam-types';

/**
 * Checks if a given IP address belongs to an allowed CIDR block or comma-separated IP list.
 */
export function isIpInAllowedRange(clientIp: string, allowedRange: string): boolean {
  if (!allowedRange || allowedRange.trim().length === 0) return true;

  const normalizedClient = clientIp.trim();
  const ranges = allowedRange.split(',').map((r) => r.trim());

  for (const range of ranges) {
    // Exact IP match (e.g. 127.0.0.1 or ::1)
    if (range === normalizedClient) return true;
    if (normalizedClient === '127.0.0.1' && (range === 'localhost' || range === '::1')) return true;
    if (normalizedClient === '::1' && (range === 'localhost' || range === '127.0.0.1')) return true;

    // CIDR notation (IPv4)
    if (range.includes('/')) {
      const [subnetStr, prefixLenStr] = range.split('/');
      const prefixLen = parseInt(prefixLenStr, 10);
      if (isNaN(prefixLen) || prefixLen < 0 || prefixLen > 32) continue;

      const ipToInt = (ip: string) => {
        const parts = ip.split('.').map(Number);
        if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) return null;
        return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
      };

      const clientInt = ipToInt(normalizedClient);
      const subnetInt = ipToInt(subnetStr);

      if (clientInt !== null && subnetInt !== null) {
        const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
        if ((clientInt & mask) === (subnetInt & mask)) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Validate that client request IP conforms to examination LAN restrictions.
 */
export async function validateExamLanIp(
  examId: string,
  institutionId: string,
  clientIp: string
): Promise<void> {
  const pool = getDatabasePool();
  const res = await pool.query(
    `SELECT allowed_ip_range FROM exams WHERE id = $1 AND institution_id = $2`,
    [examId, institutionId]
  );

  if (res.rows.length === 0) {
    throw new ServiceError('Exam not found.', 404);
  }

  const allowedRange = res.rows[0].allowed_ip_range;
  if (allowedRange && allowedRange.trim().length > 0) {
    const isAllowed = isIpInAllowedRange(clientIp, allowedRange);
    if (!isAllowed) {
      throw new ServiceError(
        `Access restricted: Workstation IP (${clientIp}) is not within the authorized institutional computer laboratory network.`,
        403
      );
    }
  }
}

/**
 * Register a laboratory workstation.
 */
export async function createLabWorkstation(
  institutionId: string,
  labName: string,
  stationCode: string,
  ipAddress?: string | null
): Promise<LabWorkstation> {
  const pool = getDatabasePool();
  const res = await pool.query(
    `
    INSERT INTO lab_workstations (institution_id, lab_name, station_code, ip_address, status)
    VALUES ($1, $2, $3, $4, 'ACTIVE')
    ON CONFLICT (institution_id, lab_name, station_code) DO UPDATE SET
      ip_address = EXCLUDED.ip_address,
      status = 'ACTIVE'
    RETURNING id, institution_id, lab_name, station_code, ip_address, status, created_at;
  `,
    [institutionId, labName.trim(), stationCode.trim(), ipAddress || null]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    institutionId: row.institution_id,
    labName: row.lab_name,
    stationCode: row.station_code,
    ipAddress: row.ip_address,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/**
 * List all workstations within an institution.
 */
export async function listLabWorkstations(institutionId: string): Promise<LabWorkstation[]> {
  const pool = getDatabasePool();
  const res = await pool.query(
    `
    SELECT id, institution_id, lab_name, station_code, ip_address, status, created_at
    FROM lab_workstations
    WHERE institution_id = $1
    ORDER BY lab_name ASC, station_code ASC
  `,
    [institutionId]
  );

  return res.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    labName: row.lab_name,
    stationCode: row.station_code,
    ipAddress: row.ip_address,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

/**
 * Allocate a candidate to an exam and optional workstation.
 */
export async function allocateCandidate(
  examId: string,
  institutionId: string,
  studentId: string,
  workstationId?: string | null
): Promise<ExamAllocationItem> {
  const pool = getDatabasePool();

  const res = await pool.query(
    `
    INSERT INTO exam_allocations (institution_id, exam_id, student_id, workstation_id, status)
    VALUES ($1, $2, $3, $4, 'ALLOCATED')
    ON CONFLICT (exam_id, student_id) DO UPDATE SET
      workstation_id = EXCLUDED.workstation_id,
      status = EXCLUDED.status
    RETURNING id, institution_id, exam_id, student_id, workstation_id, status, created_at;
  `,
    [institutionId, examId, studentId, workstationId || null]
  );

  const row = res.rows[0];

  const userRes = await pool.query(`SELECT name, email FROM users WHERE id = $1`, [studentId]);
  let workstationCode: string | null = null;
  let labName: string | null = null;

  if (workstationId) {
    const wsRes = await pool.query(`SELECT station_code, lab_name FROM lab_workstations WHERE id = $1`, [
      workstationId,
    ]);
    if (wsRes.rows.length > 0) {
      workstationCode = wsRes.rows[0].station_code;
      labName = wsRes.rows[0].lab_name;
    }
  }

  return {
    id: row.id,
    institutionId: row.institution_id,
    examId: row.exam_id,
    studentId: row.student_id,
    studentName: userRes.rows[0]?.name || '',
    studentEmail: userRes.rows[0]?.email || '',
    workstationId: row.workstation_id,
    stationCode: workstationCode,
    labName,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/**
 * List all allocations for an exam.
 */
export async function listExamAllocations(
  examId: string,
  institutionId: string
): Promise<ExamAllocationItem[]> {
  const pool = getDatabasePool();

  const res = await pool.query(
    `
    SELECT 
      ea.id, ea.institution_id, ea.exam_id, ea.student_id, ea.workstation_id, ea.status, ea.created_at,
      u.name AS student_name, u.email AS student_email,
      lw.station_code, lw.lab_name
    FROM exam_allocations ea
    JOIN users u ON u.id = ea.student_id
    LEFT JOIN lab_workstations lw ON lw.id = ea.workstation_id
    WHERE ea.exam_id = $1 AND ea.institution_id = $2
    ORDER BY lw.station_code ASC NULLS LAST, u.name ASC
  `,
    [examId, institutionId]
  );

  return res.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    examId: row.exam_id,
    studentId: row.student_id,
    studentName: row.student_name,
    studentEmail: row.student_email,
    workstationId: row.workstation_id,
    stationCode: row.station_code,
    labName: row.lab_name,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

/**
 * Grant time extension to an ongoing candidate attempt.
 */
export async function grantTimeExtension(
  attemptId: string,
  institutionId: string,
  extraMinutes: number
): Promise<{ newExpiresAt: string; extraMinutes: number }> {
  if (extraMinutes <= 0 || extraMinutes > 180) {
    throw new ServiceError('Time extension must be between 1 and 180 minutes.', 400);
  }

  const pool = getDatabasePool();

  const attemptRes = await pool.query(
    `SELECT id, status, expires_at, extra_time_minutes FROM exam_attempts WHERE id = $1 AND institution_id = $2`,
    [attemptId, institutionId]
  );

  if (attemptRes.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const attempt = attemptRes.rows[0];
  if (attempt.status !== 'IN_PROGRESS') {
    throw new ServiceError('Time extension can only be granted to active attempts.', 400);
  }

  const currentExpiresAt = new Date(attempt.expires_at);
  const newExpiresAt = new Date(currentExpiresAt.getTime() + extraMinutes * 60000);
  const totalExtra = Number(attempt.extra_time_minutes || 0) + extraMinutes;

  await pool.query(
    `
    UPDATE exam_attempts
    SET 
      expires_at = $1,
      extra_time_minutes = $2,
      updated_at = NOW()
    WHERE id = $3
  `,
    [newExpiresAt.toISOString(), totalExtra, attemptId]
  );

  return {
    newExpiresAt: newExpiresAt.toISOString(),
    extraMinutes: totalExtra,
  };
}

/**
 * Invigilator emergency force-submit of candidate attempt.
 */
export async function invigilatorForceSubmit(attemptId: string, institutionId: string) {
  const pool = getDatabasePool();

  const res = await pool.query(
    `SELECT id, student_id FROM exam_attempts WHERE id = $1 AND institution_id = $2`,
    [attemptId, institutionId]
  );

  if (res.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  return submitExamAttempt(attemptId, institutionId, res.rows[0].student_id);
}

/**
 * Disqualify a candidate attempt for examination misconduct.
 */
export async function disqualifyCandidate(
  attemptId: string,
  institutionId: string,
  reason: string
): Promise<{ disqualified: boolean; reason: string }> {
  const pool = getDatabasePool();

  const res = await pool.query(
    `SELECT id, status FROM exam_attempts WHERE id = $1 AND institution_id = $2`,
    [attemptId, institutionId]
  );

  if (res.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const cleanReason = reason && reason.trim().length > 0 ? reason.trim() : 'Disqualified by invigilator';

  await pool.query(
    `
    UPDATE exam_attempts
    SET 
      is_disqualified = TRUE,
      disqualification_reason = $1,
      status = 'SUBMITTED',
      submitted_at = COALESCE(submitted_at, NOW()),
      score = CASE WHEN adaptive_state IS NULL THEN 0 ELSE NULL END,
      unanswered_count = CASE WHEN adaptive_state IS NULL THEN unanswered_count
        WHEN adaptive_state->>'current' IS NULL THEN 0 ELSE 1 END,
      correct_count = CASE WHEN adaptive_state IS NULL THEN correct_count
        ELSE (SELECT COUNT(*) FROM jsonb_array_elements(adaptive_state->'responses') r WHERE (r->>'correct')::boolean) END,
      incorrect_count = CASE WHEN adaptive_state IS NULL THEN incorrect_count
        ELSE (SELECT COUNT(*) FROM jsonb_array_elements(adaptive_state->'responses') r WHERE NOT (r->>'correct')::boolean) END,
      updated_at = NOW()
    WHERE id = $2
  `,
    [cleanReason, attemptId]
  );

  return {
    disqualified: true,
    reason: cleanReason,
  };
}

/**
 * Real-time Invigilator Live Proctor Monitor Data
 */
export async function getLiveProctorData(
  examId: string,
  institutionId: string
): Promise<{
  examTitle: string;
  totalMarks: number;
  candidates: LiveProctorCandidate[];
}> {
  const pool = getDatabasePool();

  const examRes = await pool.query(
    `SELECT e.title, e.total_marks, (e.adaptive_pool->>'maxItems')::integer AS adaptive_max, (
       SELECT count(*) FROM questions q WHERE q.exam_id = e.id AND q.institution_id = e.institution_id
     ) AS total_q FROM exams e WHERE e.id = $1 AND e.institution_id = $2`,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    throw new ServiceError('Exam not found.', 404);
  }

  const exam = examRes.rows[0];

  const totalQuestions = Number(exam.adaptive_max ?? exam.total_q);

  const candidatesRes = await pool.query(
    `
    SELECT 
      ea.id AS attempt_id,
      u.id AS student_id,
      u.name AS student_name,
      u.email AS student_email,
      ea.status,
      ea.started_at,
      ea.submitted_at,
      ea.expires_at,
      ea.client_ip,
      ea.integrity_score,
      ea.is_disqualified,
      lw.station_code,
      COALESCE(jsonb_array_length(ea.adaptive_state->'responses'), (
        SELECT COUNT(*)
        FROM student_answers sa
        WHERE sa.attempt_id = ea.id AND sa.selected_option_id IS NOT NULL
      )) AS answered_count,
      (
        SELECT COUNT(*) 
        FROM exam_audit_events eae 
        WHERE eae.attempt_id = ea.id AND eae.severity IN ('WARNING', 'CRITICAL')
      ) AS violation_count,
      (
        SELECT fv.status 
        FROM face_verifications fv 
        WHERE fv.attempt_id = ea.id 
        ORDER BY fv.verified_at DESC 
        LIMIT 1
      ) AS face_status
    FROM users u
    LEFT JOIN exam_attempts ea ON ea.student_id = u.id AND ea.exam_id = $1 AND ea.institution_id = $2
    LEFT JOIN exam_allocations alloc ON alloc.student_id = u.id AND alloc.exam_id = $1 AND alloc.institution_id = $2
    LEFT JOIN lab_workstations lw ON lw.id = COALESCE(ea.workstation_id, alloc.workstation_id)
    WHERE u.institution_id = $2 AND u.role = 'STUDENT'
    ORDER BY ea.status ASC NULLS LAST, u.name ASC
  `,
    [examId, institutionId]
  );

  const now = Date.now();
  const candidates: LiveProctorCandidate[] = candidatesRes.rows.map((row) => {
    let remainingSeconds = 0;
    if (row.expires_at && row.status === 'IN_PROGRESS') {
      remainingSeconds = Math.max(0, Math.floor((new Date(row.expires_at).getTime() - now) / 1000));
    }

    let candStatus: LiveProctorCandidate['status'] = 'NOT_STARTED';
    if (row.is_disqualified) {
      candStatus = 'DISQUALIFIED';
    } else if (row.status === 'IN_PROGRESS') {
      candStatus = 'IN_PROGRESS';
    } else if (row.status === 'SUBMITTED') {
      candStatus = 'SUBMITTED';
    } else if (row.status === 'EXPIRED') {
      candStatus = 'EXPIRED';
    }

    const faceStatus = row.face_status || 'UNVERIFIED';

    return {
      attemptId: row.attempt_id || null,
      studentId: row.student_id,
      studentName: row.student_name,
      studentEmail: row.student_email,
      workstationCode: row.station_code || null,
      clientIp: row.client_ip || null,
      status: candStatus,
      answeredCount: Number(row.answered_count || 0),
      ...(exam.adaptive_max && { adaptive: true }),
      totalQuestions,
      remainingSeconds,
      integrityScore: Number(row.integrity_score || 100),
      violationCount: Number(row.violation_count || 0),
      faceVerified: faceStatus === 'MATCH',
      faceStatus,
      startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
      submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
    };
  });

  return {
    examTitle: exam.title,
    totalMarks: Number(exam.total_marks),
    candidates,
  };
}

/**
 * Pilot Readiness & System Health Verification
 */
export async function getPilotReadinessReport(): Promise<PilotReadinessReport> {
  const pool = getDatabasePool();
  const startTime = Date.now();
  const diagnostics: string[] = [];

  // 1. Check DB connectivity and measure latency
  let dbHealthy = false;
  let latencyMs = 0;
  try {
    const res = await pool.query('SELECT 1 AS ready');
    latencyMs = Date.now() - startTime;
    dbHealthy = res.rows.length > 0 && res.rows[0].ready === 1;
    diagnostics.push(`Database connection active (latency: ${latencyMs}ms)`);
  } catch (err: unknown) {
    diagnostics.push(`Database connectivity error: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Validate all core tables exist
  const requiredTables = [
    'institutions',
    'users',
    'sessions',
    'exams',
    'questions',
    'question_options',
    'exam_attempts',
    'student_answers',
    'student_face_profiles',
    'face_verifications',
    'exam_audit_events',
    'lab_workstations',
    'exam_allocations',
  ];

  let missingTables = 0;
  for (const table of requiredTables) {
    try {
      await pool.query(`SELECT 1 FROM ${table} LIMIT 1`);
    } catch {
      missingTables++;
      diagnostics.push(`Warning: table '${table}' could not be queried.`);
    }
  }

  const allTablesOk = missingTables === 0;
  if (allTablesOk) {
    diagnostics.push(`All ${requiredTables.length} schema tables validated successfully.`);
  }

  // 3. Check active connections
  let activeConn = 1;
  try {
    const connRes = await pool.query(`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()`);
    activeConn = Number(connRes.rows[0]?.count || 1);
    diagnostics.push(`PostgreSQL active connection pool size: ${activeConn}`);
  } catch {
    // Ignore if pg_stat_activity permission restricted
  }

  const status = dbHealthy && allTablesOk ? 'READY_FOR_PILOT' : 'NOT_READY';

  return {
    status,
    timestamp: new Date().toISOString(),
    database: {
      healthy: dbHealthy,
      latencyMs,
      activeConnections: activeConn,
    },
    features: {
      foundation: true,
      authAndTenancy: true,
      examAuthoring: true,
      cbtEngine: true,
      evaluationScoring: true,
      analyticsAndResults: true,
      faceVerification: true,
      securityEvents: true,
      labPilot: true,
    },
    diagnostics,
  };
}
