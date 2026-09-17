import { Pool } from 'pg';
import { getDatabasePool } from './db';
import { ServiceError } from './cbt-service';

export interface EligibilityResult {
  eligible: boolean;
  reason?: string;
  candidate: {
    id: string;
    name: string;
    email: string;
    department: string | null;
    batch: string | null;
    status: string;
  };
  exam: {
    id: string;
    title: string;
    startsAt: string | null;
    endsAt: string | null;
    maxAttempts: number;
    targetDepartment: string | null;
    targetBatch: string | null;
  };
  completedAttemptsCount: number;
}

export interface InvigilatorRosterEntry {
  studentId: string;
  studentName: string;
  studentEmail: string;
  department: string | null;
  batch: string | null;
  workstationId: string | null;
  workstationCode: string | null;
  labName: string | null;
  allocationStatus: 'ALLOCATED' | 'PRESENT' | 'ABSENT' | 'DISQUALIFIED';
  attemptStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'SUBMITTED' | 'EXPIRED' | 'DISQUALIFIED';
  attemptId: string | null;
  score: number | null;
  integrityScore: number | null;
  faceVerified: boolean;
}

/**
 * Checks whether a candidate is eligible to sit for an exam.
 * Enforces account status, scheduling window, department/batch matching, and attempt limits.
 */
export async function checkCandidateEligibility(
  examId: string,
  studentId: string,
  institutionId: string,
  poolOverride?: Pool
): Promise<EligibilityResult> {
  const pool = poolOverride || getDatabasePool();

  // 1. Fetch exam details
  const examRes = await pool.query(
    `SELECT id, title, starts_at, ends_at, max_attempts, target_department, target_batch, status
     FROM exams
     WHERE id = $1 AND institution_id = $2`,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    throw new ServiceError('Examination not found', 404);
  }

  const exam = examRes.rows[0];
  if (exam.status !== 'PUBLISHED') {
    return {
      eligible: false,
      reason: 'Examination is not yet published',
      candidate: { id: studentId, name: '', email: '', department: null, batch: null, status: '' },
      exam: {
        id: exam.id,
        title: exam.title,
        startsAt: exam.starts_at ? new Date(exam.starts_at).toISOString() : null,
        endsAt: exam.ends_at ? new Date(exam.ends_at).toISOString() : null,
        maxAttempts: exam.max_attempts || 1,
        targetDepartment: exam.target_department,
        targetBatch: exam.target_batch,
      },
      completedAttemptsCount: 0,
    };
  }

  // 2. Fetch student user details
  const userRes = await pool.query(
    `SELECT id, name, email, department, batch, status
     FROM users
     WHERE id = $1 AND institution_id = $2 AND role = 'STUDENT'`,
    [studentId, institutionId]
  );

  if (userRes.rows.length === 0) {
    throw new ServiceError('Candidate not found in institution', 404);
  }

  const user = userRes.rows[0];
  const userStatus = user.status || 'ACTIVE';

  const candidateInfo = {
    id: user.id,
    name: user.name,
    email: user.email,
    department: user.department || null,
    batch: user.batch || null,
    status: userStatus,
  };

  const examInfo = {
    id: exam.id,
    title: exam.title,
    startsAt: exam.starts_at ? new Date(exam.starts_at).toISOString() : null,
    endsAt: exam.ends_at ? new Date(exam.ends_at).toISOString() : null,
    maxAttempts: exam.max_attempts || 1,
    targetDepartment: exam.target_department,
    targetBatch: exam.target_batch,
  };

  // 3. Check student account status
  if (userStatus === 'SUSPENDED') {
    return {
      eligible: false,
      reason: 'Candidate account is suspended. Examination access denied.',
      candidate: candidateInfo,
      exam: examInfo,
      completedAttemptsCount: 0,
    };
  }

  if (userStatus === 'PENDING') {
    return {
      eligible: false,
      reason: 'Candidate account is pending activation.',
      candidate: candidateInfo,
      exam: examInfo,
      completedAttemptsCount: 0,
    };
  }

  // 4. Schedule window checks
  const now = new Date();
  if (exam.starts_at && new Date(exam.starts_at) > now) {
    return {
      eligible: false,
      reason: `Examination schedule window has not started yet (starts at ${new Date(exam.starts_at).toISOString()})`,
      candidate: candidateInfo,
      exam: examInfo,
      completedAttemptsCount: 0,
    };
  }

  if (exam.ends_at && new Date(exam.ends_at) < now) {
    return {
      eligible: false,
      reason: `Examination schedule window closed at ${new Date(exam.ends_at).toISOString()}`,
      candidate: candidateInfo,
      exam: examInfo,
      completedAttemptsCount: 0,
    };
  }

  // 5. Cohort matching (department and batch)
  if (exam.target_department && exam.target_department.trim().length > 0) {
    if (!user.department || user.department.trim().toLowerCase() !== exam.target_department.trim().toLowerCase()) {
      return {
        eligible: false,
        reason: `Examination is restricted to Department: "${exam.target_department}". Candidate belongs to: "${user.department || 'None'}" (Department mismatch)`,
        candidate: candidateInfo,
        exam: examInfo,
        completedAttemptsCount: 0,
      };
    }
  }

  if (exam.target_batch && exam.target_batch.trim().length > 0) {
    if (!user.batch || user.batch.trim().toLowerCase() !== exam.target_batch.trim().toLowerCase()) {
      return {
        eligible: false,
        reason: `Examination is restricted to Batch: "${exam.target_batch}". Candidate belongs to: "${user.batch || 'None'}" (Batch mismatch)`,
        candidate: candidateInfo,
        exam: examInfo,
        completedAttemptsCount: 0,
      };
    }
  }

  // 6. Attempt limit enforcement
  const attemptsRes = await pool.query(
    `SELECT COUNT(*)::int AS count
     FROM exam_attempts
     WHERE exam_id = $1 AND student_id = $2 AND institution_id = $3 AND status IN ('SUBMITTED', 'EXPIRED')`,
    [examId, studentId, institutionId]
  );
  const completedCount = attemptsRes.rows[0].count;

  if (completedCount >= examInfo.maxAttempts) {
    return {
      eligible: false,
      reason: `Candidate has completed the maximum permitted attempts (${examInfo.maxAttempts})`,
      candidate: candidateInfo,
      exam: examInfo,
      completedAttemptsCount: completedCount,
    };
  }

  return {
    eligible: true,
    candidate: candidateInfo,
    exam: examInfo,
    completedAttemptsCount: completedCount,
  };
}

/**
 * Updates schedule and cohort policy on an exam.
 */
export async function updateExamSchedule(
  institutionId: string,
  teacherId: string,
  examId: string,
  schedule: {
    startsAt?: string | null;
    endsAt?: string | null;
    maxAttempts?: number;
    targetDepartment?: string | null;
    targetBatch?: string | null;
  },
  poolOverride?: Pool
): Promise<{ success: boolean; examId: string }> {
  const pool = poolOverride || getDatabasePool();

  if (schedule.startsAt && schedule.endsAt) {
    const start = new Date(schedule.startsAt);
    const end = new Date(schedule.endsAt);
    if (end <= start) {
      throw new ServiceError('Schedule end time must be strictly after start time', 400);
    }
  }

  const maxAttempts = schedule.maxAttempts !== undefined ? Math.min(Math.max(schedule.maxAttempts, 1), 10) : 1;

  const res = await pool.query(
    `UPDATE exams
     SET starts_at = COALESCE($1, starts_at),
         ends_at = COALESCE($2, ends_at),
         max_attempts = COALESCE($3, max_attempts),
         target_department = COALESCE($4, target_department),
         target_batch = COALESCE($5, target_batch),
         updated_at = NOW()
     WHERE id = $6 AND institution_id = $7
     RETURNING id`,
    [
      schedule.startsAt !== undefined ? schedule.startsAt : null,
      schedule.endsAt !== undefined ? schedule.endsAt : null,
      maxAttempts,
      schedule.targetDepartment !== undefined ? schedule.targetDepartment : null,
      schedule.targetBatch !== undefined ? schedule.targetBatch : null,
      examId,
      institutionId,
    ]
  );

  if (res.rowCount === 0) {
    throw new ServiceError('Exam not found in this institution', 404);
  }

  return { success: true, examId };
}

/**
 * Automatically allocates lab workstations to candidates for an exam in batch.
 */
export async function allocateWorkstationsBatch(
  params: {
    institutionId: string;
    examId: string;
    labName?: string;
    studentIds?: string[];
  },
  poolOverride?: Pool
): Promise<{
  allocatedCount: number;
  allocations: Array<{
    studentId: string;
    studentName: string;
    studentEmail: string;
    workstationId: string;
    workstationCode: string;
    labName: string;
  }>;
}> {
  const pool = poolOverride || getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Fetch available workstations
    let wsQuery = `SELECT id, lab_name, station_code FROM lab_workstations WHERE institution_id = $1 AND status = 'ACTIVE'`;
    const wsValues: unknown[] = [params.institutionId];
    if (params.labName) {
      wsQuery += ` AND lab_name = $2`;
      wsValues.push(params.labName);
    }
    wsQuery += ` ORDER BY lab_name ASC, station_code ASC`;

    const wsRes = await client.query(wsQuery, wsValues);
    if (wsRes.rows.length === 0) {
      throw new ServiceError('No active workstations available for allocation', 400);
    }

    const workstations = wsRes.rows;

    // 2. Fetch students to allocate
    let students: Array<{ id: string; name: string; email: string }> = [];

    if (params.studentIds && params.studentIds.length > 0) {
      const sRes = await client.query(
        `SELECT id, name, email FROM users WHERE id = ANY($1::uuid[]) AND institution_id = $2 AND role = 'STUDENT'`,
        [params.studentIds, params.institutionId]
      );
      students = sRes.rows;
    } else {
      // Look up target department/batch of the exam
      const examRes = await client.query(
        `SELECT target_department, target_batch FROM exams WHERE id = $1 AND institution_id = $2`,
        [params.examId, params.institutionId]
      );
      if (examRes.rows.length === 0) {
        throw new ServiceError('Exam not found', 404);
      }

      const exam = examRes.rows[0];
      const conditions = [`institution_id = $1`, `role = 'STUDENT'`, `status = 'ACTIVE'`];
      const values: unknown[] = [params.institutionId];
      let idx = 2;

      if (exam.target_department) {
        conditions.push(`department = $${idx++}`);
        values.push(exam.target_department);
      }
      if (exam.target_batch) {
        conditions.push(`batch = $${idx++}`);
        values.push(exam.target_batch);
      }

      const sRes = await client.query(
        `SELECT id, name, email FROM users WHERE ${conditions.join(' AND ')} ORDER BY name ASC`,
        values
      );
      students = sRes.rows;
    }

    if (students.length === 0) {
      throw new ServiceError('No eligible candidates found for allocation', 400);
    }

    const allocations: Array<{
      studentId: string;
      studentName: string;
      studentEmail: string;
      workstationId: string;
      workstationCode: string;
      labName: string;
    }> = [];

    for (let i = 0; i < students.length; i++) {
      const student = students[i];
      const ws = workstations[i % workstations.length]; // Distribute across available stations

      await client.query(
        `INSERT INTO exam_allocations (institution_id, exam_id, student_id, workstation_id, status)
         VALUES ($1, $2, $3, $4, 'ALLOCATED')
         ON CONFLICT (exam_id, student_id)
         DO UPDATE SET workstation_id = EXCLUDED.workstation_id, status = 'ALLOCATED', created_at = NOW()`,
        [params.institutionId, params.examId, student.id, ws.id]
      );

      allocations.push({
        studentId: student.id,
        studentName: student.name,
        studentEmail: student.email,
        workstationId: ws.id,
        workstationCode: ws.station_code,
        labName: ws.lab_name,
      });
    }

    await client.query('COMMIT');
    return { allocatedCount: allocations.length, allocations };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Retrieves the live candidate roster for invigilators.
 */
export async function getInvigilatorRoster(
  institutionId: string,
  examId: string,
  poolOverride?: Pool
): Promise<InvigilatorRosterEntry[]> {
  const pool = poolOverride || getDatabasePool();

  const query = `
    SELECT 
      u.id AS student_id,
      u.name AS student_name,
      u.email AS student_email,
      u.department,
      u.batch,
      alloc.workstation_id,
      ws.station_code AS workstation_code,
      ws.lab_name,
      COALESCE(alloc.status, 'ALLOCATED') AS allocation_status,
      ea.id AS attempt_id,
      COALESCE(ea.status, 'NOT_STARTED') AS attempt_status,
      ea.score,
      ea.integrity_score,
      COALESCE((
        SELECT is_verified 
        FROM face_verifications fv 
        WHERE fv.attempt_id = ea.id 
        ORDER BY verified_at DESC LIMIT 1
      ), false) AS face_verified
    FROM users u
    LEFT JOIN exam_allocations alloc 
      ON alloc.student_id = u.id AND alloc.exam_id = $1 AND alloc.institution_id = $2
    LEFT JOIN lab_workstations ws 
      ON ws.id = alloc.workstation_id
    LEFT JOIN exam_attempts ea 
      ON ea.student_id = u.id AND ea.exam_id = $1 AND ea.institution_id = $2
    WHERE u.institution_id = $2 
      AND (alloc.id IS NOT NULL OR ea.id IS NOT NULL)
    ORDER BY ws.lab_name ASC NULLS LAST, ws.station_code ASC NULLS LAST, u.name ASC
  `;

  const res = await pool.query(query, [examId, institutionId]);

  return res.rows.map((row) => ({
    studentId: row.student_id,
    studentName: row.student_name,
    studentEmail: row.student_email,
    department: row.department,
    batch: row.batch,
    workstationId: row.workstation_id,
    workstationCode: row.workstation_code,
    labName: row.lab_name,
    allocationStatus: row.allocation_status,
    attemptStatus: row.attempt_status,
    attemptId: row.attempt_id,
    score: row.score !== null ? Number(row.score) : null,
    integrityScore: row.integrity_score !== null ? Number(row.integrity_score) : null,
    faceVerified: Boolean(row.face_verified),
  }));
}

/**
 * Marks candidate attendance (PRESENT / ABSENT).
 */
export async function markCandidateAttendance(
  institutionId: string,
  examId: string,
  studentId: string,
  status: 'PRESENT' | 'ABSENT' | 'ALLOCATED',
  poolOverride?: Pool
): Promise<{ success: boolean; status: string }> {
  const pool = poolOverride || getDatabasePool();

  const res = await pool.query(
    `UPDATE exam_allocations
     SET status = $1
     WHERE exam_id = $2 AND student_id = $3 AND institution_id = $4
     RETURNING id`,
    [status, examId, studentId, institutionId]
  );

  if (res.rowCount === 0) {
    // If no allocation existed yet, insert one
    await pool.query(
      `INSERT INTO exam_allocations (institution_id, exam_id, student_id, status)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (exam_id, student_id) DO UPDATE SET status = EXCLUDED.status`,
      [institutionId, examId, studentId, status]
    );
  }

  return { success: true, status };
}

/**
 * Generates an official attendance / sign-in sheet CSV for invigilators.
 */
export async function exportAttendanceSheetCSV(
  institutionId: string,
  examId: string,
  poolOverride?: Pool
): Promise<string> {
  const roster = await getInvigilatorRoster(institutionId, examId, poolOverride);

  const headers = [
    'Student ID',
    'Candidate Name',
    'Email',
    'Department',
    'Batch',
    'Lab Room',
    'Workstation Code',
    'Attendance Status',
    'Candidate Signature',
  ];

  const rows = roster.map((r) => {
    const clean = (val: string | null | undefined) => `"${(val || '').replace(/"/g, '""')}"`;
    return [
      clean(r.studentId),
      clean(r.studentName),
      clean(r.studentEmail),
      clean(r.department),
      clean(r.batch),
      clean(r.labName),
      clean(r.workstationCode),
      r.allocationStatus,
      '________________________',
    ].join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}
