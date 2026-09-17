import { Pool } from 'pg';
import { getDatabasePool } from './db';
import { hashPassword } from './password';
import { Role, ROLES } from './auth';

export interface DepartmentRecord {
  id: string;
  institutionId: string;
  code: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface BatchRecord {
  id: string;
  institutionId: string;
  departmentId: string | null;
  code: string;
  name: string;
  year: number;
  departmentName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserImportInput {
  name: string;
  email: string;
  role: Role;
  department?: string | null;
  batch?: string | null;
  password?: string;
}

export interface UserImportResult {
  total: number;
  imported: number;
  skipped: number;
  failed: number;
  users: Array<{
    id: string;
    email: string;
    name: string;
    role: string;
    department?: string | null;
    batch?: string | null;
    status: string;
  }>;
  errors: Array<{
    row: number;
    email?: string;
    error: string;
  }>;
}

export interface AdminAuditLogRecord {
  id: string;
  institutionId: string;
  actorId: string;
  actorName?: string;
  actorEmail?: string;
  action: string;
  targetType: string;
  targetId: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

/**
 * Records an administrative audit event.
 */
export async function logAdminAction(
  params: {
    institutionId: string;
    actorId: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    details?: Record<string, unknown>;
    ipAddress?: string | null;
  },
  poolOverride?: Pool
): Promise<string> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `INSERT INTO admin_audit_logs (
      institution_id, actor_id, action, target_type, target_id, details, ip_address
    ) VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING id`,
    [
      params.institutionId,
      params.actorId,
      params.action,
      params.targetType,
      params.targetId || null,
      JSON.stringify(params.details || {}),
      params.ipAddress || null,
    ]
  );
  return res.rows[0].id;
}

/**
 * Queries administrative audit logs with filtering and pagination.
 */
export async function getAdminAuditLogs(
  params: {
    institutionId: string;
    actorId?: string;
    action?: string;
    targetType?: string;
    searchQuery?: string;
    fromDate?: string;
    toDate?: string;
    limit?: number;
    offset?: number;
  },
  poolOverride?: Pool
): Promise<{ logs: AdminAuditLogRecord[]; total: number }> {
  const pool = poolOverride || getDatabasePool();
  const conditions: string[] = ['a.institution_id = $1'];
  const values: unknown[] = [params.institutionId];
  let idx = 2;

  if (params.actorId) {
    conditions.push(`a.actor_id = $${idx++}`);
    values.push(params.actorId);
  }

  if (params.action) {
    conditions.push(`a.action ILIKE $${idx++}`);
    values.push(`%${params.action}%`);
  }

  if (params.targetType) {
    conditions.push(`a.target_type = $${idx++}`);
    values.push(params.targetType);
  }

  if (params.searchQuery) {
    conditions.push(`(a.action ILIKE $${idx} OR a.target_type ILIKE $${idx} OR u.name ILIKE $${idx} OR u.email ILIKE $${idx})`);
    values.push(`%${params.searchQuery}%`);
    idx++;
  }

  if (params.fromDate) {
    conditions.push(`a.created_at >= $${idx++}`);
    values.push(params.fromDate);
  }

  if (params.toDate) {
    conditions.push(`a.created_at <= $${idx++}`);
    values.push(params.toDate);
  }

  const whereClause = conditions.join(' AND ');

  const countRes = await pool.query(
    `SELECT COUNT(*) as count 
     FROM admin_audit_logs a 
     LEFT JOIN users u ON u.id = a.actor_id 
     WHERE ${whereClause}`,
    values
  );
  const total = parseInt(countRes.rows[0].count, 10);

  const limit = Math.min(Math.max(params.limit || 50, 1), 500);
  const offset = Math.max(params.offset || 0, 0);

  values.push(limit, offset);
  const dataRes = await pool.query(
    `SELECT 
       a.id,
       a.institution_id,
       a.actor_id,
       u.name AS actor_name,
       u.email AS actor_email,
       a.action,
       a.target_type,
       a.target_id,
       a.details,
       a.ip_address,
       a.created_at
     FROM admin_audit_logs a
     LEFT JOIN users u ON u.id = a.actor_id
     WHERE ${whereClause}
     ORDER BY a.created_at DESC
     LIMIT $${idx++} OFFSET $${idx++}`,
    values
  );

  const logs: AdminAuditLogRecord[] = dataRes.rows.map((r) => ({
    id: r.id,
    institutionId: r.institution_id,
    actorId: r.actor_id,
    actorName: r.actor_name || undefined,
    actorEmail: r.actor_email || undefined,
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    details: (typeof r.details === 'object' && r.details !== null) ? r.details : {},
    ipAddress: r.ip_address,
    createdAt: new Date(r.created_at).toISOString(),
  }));

  return { logs, total };
}

/**
 * Creates a department in an institution.
 */
export async function createDepartment(
  institutionId: string,
  code: string,
  name: string,
  actorId?: string,
  poolOverride?: Pool
): Promise<DepartmentRecord> {
  const pool = poolOverride || getDatabasePool();
  const trimmedCode = code.trim().toUpperCase();
  const trimmedName = name.trim();

  if (!trimmedCode || !trimmedName) {
    throw new Error('Department code and name are required');
  }

  const res = await pool.query(
    `INSERT INTO departments (institution_id, code, name)
     VALUES ($1, $2, $3)
     RETURNING id, institution_id, code, name, created_at, updated_at`,
    [institutionId, trimmedCode, trimmedName]
  );

  const dept = {
    id: res.rows[0].id,
    institutionId: res.rows[0].institution_id,
    code: res.rows[0].code,
    name: res.rows[0].name,
    createdAt: new Date(res.rows[0].created_at).toISOString(),
    updatedAt: new Date(res.rows[0].updated_at).toISOString(),
  };

  if (actorId) {
    await logAdminAction(
      {
        institutionId,
        actorId,
        action: 'DEPARTMENT_CREATE',
        targetType: 'DEPARTMENT',
        targetId: dept.id,
        details: { code: dept.code, name: dept.name },
      },
      pool
    );
  }

  return dept;
}

/**
 * Lists all departments for an institution.
 */
export async function listDepartments(
  institutionId: string,
  poolOverride?: Pool
): Promise<DepartmentRecord[]> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `SELECT id, institution_id, code, name, created_at, updated_at
     FROM departments
     WHERE institution_id = $1
     ORDER BY name ASC`,
    [institutionId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    institutionId: r.institution_id,
    code: r.code,
    name: r.name,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

/**
 * Deletes a department if it exists in the institution.
 */
export async function deleteDepartment(
  institutionId: string,
  departmentId: string,
  actorId?: string,
  poolOverride?: Pool
): Promise<boolean> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `DELETE FROM departments WHERE id = $1 AND institution_id = $2 RETURNING id`,
    [departmentId, institutionId]
  );

  if (res.rowCount && res.rowCount > 0) {
    if (actorId) {
      await logAdminAction(
        {
          institutionId,
          actorId,
          action: 'DEPARTMENT_DELETE',
          targetType: 'DEPARTMENT',
          targetId: departmentId,
        },
        pool
      );
    }
    return true;
  }
  return false;
}

/**
 * Creates a batch in an institution.
 */
export async function createBatch(
  institutionId: string,
  code: string,
  name: string,
  departmentId?: string | null,
  year?: number,
  actorId?: string,
  poolOverride?: Pool
): Promise<BatchRecord> {
  const pool = poolOverride || getDatabasePool();
  const trimmedCode = code.trim().toUpperCase();
  const trimmedName = name.trim();
  const batchYear = year || new Date().getFullYear();

  if (!trimmedCode || !trimmedName) {
    throw new Error('Batch code and name are required');
  }

  const res = await pool.query(
    `INSERT INTO batches (institution_id, code, name, department_id, year)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, institution_id, code, name, department_id, year, created_at, updated_at`,
    [institutionId, trimmedCode, trimmedName, departmentId || null, batchYear]
  );

  const batch = {
    id: res.rows[0].id,
    institutionId: res.rows[0].institution_id,
    departmentId: res.rows[0].department_id,
    code: res.rows[0].code,
    name: res.rows[0].name,
    year: res.rows[0].year,
    createdAt: new Date(res.rows[0].created_at).toISOString(),
    updatedAt: new Date(res.rows[0].updated_at).toISOString(),
  };

  if (actorId) {
    await logAdminAction(
      {
        institutionId,
        actorId,
        action: 'BATCH_CREATE',
        targetType: 'BATCH',
        targetId: batch.id,
        details: { code: batch.code, name: batch.name, departmentId, year: batch.year },
      },
      pool
    );
  }

  return batch;
}

/**
 * Lists all batches for an institution.
 */
export async function listBatches(
  institutionId: string,
  departmentId?: string,
  poolOverride?: Pool
): Promise<BatchRecord[]> {
  const pool = poolOverride || getDatabasePool();
  let query = `
    SELECT b.id, b.institution_id, b.code, b.name, b.department_id, b.year, b.created_at, b.updated_at,
           d.name AS department_name
    FROM batches b
    LEFT JOIN departments d ON d.id = b.department_id
    WHERE b.institution_id = $1
  `;
  const params: unknown[] = [institutionId];

  if (departmentId) {
    query += ` AND b.department_id = $2`;
    params.push(departmentId);
  }

  query += ` ORDER BY b.year DESC, b.name ASC`;

  const res = await pool.query(query, params);

  return res.rows.map((r) => ({
    id: r.id,
    institutionId: r.institution_id,
    departmentId: r.department_id,
    code: r.code,
    name: r.name,
    year: r.year,
    departmentName: r.department_name || undefined,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

/**
 * Deletes a batch if it exists in the institution.
 */
export async function deleteBatch(
  institutionId: string,
  batchId: string,
  actorId?: string,
  poolOverride?: Pool
): Promise<boolean> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `DELETE FROM batches WHERE id = $1 AND institution_id = $2 RETURNING id`,
    [batchId, institutionId]
  );

  if (res.rowCount && res.rowCount > 0) {
    if (actorId) {
      await logAdminAction(
        {
          institutionId,
          actorId,
          action: 'BATCH_DELETE',
          targetType: 'BATCH',
          targetId: batchId,
        },
        pool
      );
    }
    return true;
  }
  return false;
}

/**
 * Parses CSV text to UserImportInput array.
 * Supports headers: name, email, role, department, batch, password
 */
export function parseUserImportCSV(csvText: string): UserImportInput[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return [];

  const headerLine = lines[0];
  const headers = headerLine.split(',').map((h) => h.trim().toLowerCase().replace(/^["']|["']$/g, ''));

  const nameIdx = headers.indexOf('name');
  const emailIdx = headers.indexOf('email');
  const roleIdx = headers.indexOf('role');
  const deptIdx = headers.indexOf('department');
  const batchIdx = headers.indexOf('batch');
  const passIdx = headers.indexOf('password');

  if (emailIdx === -1 || nameIdx === -1) {
    throw new Error('CSV must contain at least "email" and "name" columns in header');
  }

  const results: UserImportInput[] = [];

  for (let i = 1; i < lines.length; i++) {
    const rawCols = lines[i].split(',').map((c) => c.trim().replace(/^["']|["']$/g, ''));
    if (rawCols.length <= 1 && !rawCols[0]) continue;

    const email = rawCols[emailIdx] || '';
    const name = rawCols[nameIdx] || '';
    const roleStr = (roleIdx !== -1 && rawCols[roleIdx]) ? rawCols[roleIdx].toUpperCase() : 'STUDENT';
    const role = (ROLES.includes(roleStr as Role) ? roleStr : 'STUDENT') as Role;
    const department = deptIdx !== -1 ? rawCols[deptIdx] || null : null;
    const batch = batchIdx !== -1 ? rawCols[batchIdx] || null : null;
    const password = passIdx !== -1 ? rawCols[passIdx] || undefined : undefined;

    results.push({ name, email, role, department, batch, password });
  }

  return results;
}

/**
 * Bulk imports users into an institution.
 * Performs validation, duplicate detection, password hashing, atomic or partial import,
 * and logs an audit log entry.
 */
export async function bulkImportUsers(
  params: {
    institutionId: string;
    actorId: string;
    users: UserImportInput[];
    skipDuplicates?: boolean;
    defaultPassword?: string;
  },
  poolOverride?: Pool
): Promise<UserImportResult> {
  const pool = poolOverride || getDatabasePool();
  const defaultPass = params.defaultPassword || 'StudentDefault2026!';
  const defaultHash = await hashPassword(defaultPass);

  const seenEmails = new Set<string>();
  const validRows: Array<{ input: UserImportInput; normalizedEmail: string; rowNum: number; passHash: string }> = [];
  const errors: Array<{ row: number; email?: string; error: string }> = [];

  for (let i = 0; i < params.users.length; i++) {
    const rowNum = i + 1;
    const u = params.users[i];

    if (!u.email || typeof u.email !== 'string' || !u.email.includes('@')) {
      errors.push({ row: rowNum, email: u.email, error: 'Invalid email address format' });
      continue;
    }

    const normEmail = u.email.trim().toLowerCase();
    if (seenEmails.has(normEmail)) {
      errors.push({ row: rowNum, email: u.email, error: 'Duplicate email in import dataset' });
      continue;
    }
    seenEmails.add(normEmail);

    if (!u.name || typeof u.name !== 'string' || u.name.trim().length === 0) {
      errors.push({ row: rowNum, email: u.email, error: 'Missing or empty name' });
      continue;
    }

    if (u.role && !ROLES.includes(u.role)) {
      errors.push({ row: rowNum, email: u.email, error: `Invalid role: ${u.role}. Allowed: ${ROLES.join(', ')}` });
      continue;
    }

    let passHash = defaultHash;
    if (u.password && u.password.length >= 8) {
      passHash = await hashPassword(u.password);
    }

    validRows.push({
      input: u,
      normalizedEmail: normEmail,
      rowNum,
      passHash,
    });
  }

  if (validRows.length === 0) {
    return {
      total: params.users.length,
      imported: 0,
      skipped: 0,
      failed: errors.length,
      users: [],
      errors,
    };
  }

  const client = await pool.connect();
  const importedUsers: UserImportResult['users'] = [];
  let skipped = 0;

  try {
    await client.query('BEGIN');

    for (const item of validRows) {
      const existing = await client.query(
        `SELECT id FROM users WHERE LOWER(email) = $1`,
        [item.normalizedEmail]
      );

      if (existing.rows.length > 0) {
        if (params.skipDuplicates) {
          skipped++;
          continue;
        } else {
          errors.push({
            row: item.rowNum,
            email: item.normalizedEmail,
            error: 'User with this email already exists',
          });
          continue;
        }
      }

      const insertRes = await client.query(
        `INSERT INTO users (
          institution_id, email, name, password_hash, role, department, batch, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE')
        RETURNING id, institution_id, email, name, role, department, batch, status`,
        [
          params.institutionId,
          item.normalizedEmail,
          item.input.name.trim(),
          item.passHash,
          item.input.role || 'STUDENT',
          item.input.department || null,
          item.input.batch || null,
        ]
      );

      const r = insertRes.rows[0];
      importedUsers.push({
        id: r.id,
        email: r.email,
        name: r.name,
        role: r.role,
        department: r.department,
        batch: r.batch,
        status: r.status,
      });
    }

    // Log admin audit action inside the same transaction
    await client.query(
      `INSERT INTO admin_audit_logs (
        institution_id, actor_id, action, target_type, target_id, details
      ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        params.institutionId,
        params.actorId,
        'USER_BULK_IMPORT',
        'USERS',
        null,
        JSON.stringify({
          totalProcessed: params.users.length,
          importedCount: importedUsers.length,
          skippedCount: skipped,
          failedCount: errors.length,
        }),
      ]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return {
    total: params.users.length,
    imported: importedUsers.length,
    skipped,
    failed: errors.length,
    users: importedUsers,
    errors,
  };
}

/**
 * Updates a user's status (ACTIVE, SUSPENDED, PENDING) with tenant isolation.
 * When suspended, actively revokes all open sessions for that user.
 */
export async function updateUserStatus(
  params: {
    institutionId: string;
    actorId: string;
    userId: string;
    status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
    reason?: string;
  },
  poolOverride?: Pool
): Promise<{ success: boolean; status: string }> {
  const pool = poolOverride || getDatabasePool();

  if (!['ACTIVE', 'SUSPENDED', 'PENDING'].includes(params.status)) {
    throw new Error('Invalid status. Allowed: ACTIVE, SUSPENDED, PENDING');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const updateRes = await client.query(
      `UPDATE users 
       SET status = $1, updated_at = NOW()
       WHERE id = $2 AND institution_id = $3
       RETURNING id, email, status`,
      [params.status, params.userId, params.institutionId]
    );

    if (updateRes.rowCount === 0) {
      await client.query('ROLLBACK');
      throw new Error('User not found in this institution');
    }

    // If suspended, revoke all active sessions immediately
    if (params.status === 'SUSPENDED') {
      await client.query(
        `UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
        [params.userId]
      );
    }

    // Audit log
    await client.query(
      `INSERT INTO admin_audit_logs (
        institution_id, actor_id, action, target_type, target_id, details
      ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        params.institutionId,
        params.actorId,
        'USER_STATUS_CHANGE',
        'USER',
        params.userId,
        JSON.stringify({
          newStatus: params.status,
          userEmail: updateRes.rows[0].email,
          reason: params.reason || null,
        }),
      ]
    );

    await client.query('COMMIT');
    return { success: true, status: params.status };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Updates a user's department and batch cohort.
 */
export async function updateUserCohort(
  params: {
    institutionId: string;
    actorId: string;
    userId: string;
    department?: string | null;
    batch?: string | null;
  },
  poolOverride?: Pool
): Promise<{ success: boolean; department: string | null; batch: string | null }> {
  const pool = poolOverride || getDatabasePool();
  const updateRes = await pool.query(
    `UPDATE users
     SET department = $1, batch = $2, updated_at = NOW()
     WHERE id = $3 AND institution_id = $4
     RETURNING id, email, department, batch`,
    [params.department || null, params.batch || null, params.userId, params.institutionId]
  );

  if (updateRes.rowCount === 0) {
    throw new Error('User not found in this institution');
  }

  await logAdminAction(
    {
      institutionId: params.institutionId,
      actorId: params.actorId,
      action: 'USER_COHORT_UPDATE',
      targetType: 'USER',
      targetId: params.userId,
      details: {
        department: params.department || null,
        batch: params.batch || null,
      },
    },
    pool
  );

  return {
    success: true,
    department: updateRes.rows[0].department,
    batch: updateRes.rows[0].batch,
  };
}

/**
 * Resets a user's password and revokes existing sessions.
 */
export async function resetUserPassword(
  params: {
    institutionId: string;
    actorId: string;
    userId: string;
    newPassword: string;
  },
  poolOverride?: Pool
): Promise<{ success: boolean }> {
  const pool = poolOverride || getDatabasePool();
  if (!params.newPassword || params.newPassword.length < 8) {
    throw new Error('Password must be at least 8 characters long');
  }

  const passHash = await hashPassword(params.newPassword);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updateRes = await client.query(
      `UPDATE users SET password_hash = $1, updated_at = NOW()
       WHERE id = $2 AND institution_id = $3
       RETURNING id, email`,
      [passHash, params.userId, params.institutionId]
    );

    if (updateRes.rowCount === 0) {
      await client.query('ROLLBACK');
      throw new Error('User not found in this institution');
    }

    await client.query(
      `UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
      [params.userId]
    );

    await client.query(
      `INSERT INTO admin_audit_logs (
        institution_id, actor_id, action, target_type, target_id, details
      ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        params.institutionId,
        params.actorId,
        'USER_PASSWORD_RESET',
        'USER',
        params.userId,
        JSON.stringify({ userEmail: updateRes.rows[0].email }),
      ]
    );

    await client.query('COMMIT');
    return { success: true };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
