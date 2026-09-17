import { Pool } from 'pg';
import { getDatabasePool } from './db';
import { ServiceError } from './cbt-service';

export interface NotificationRecord {
  id: string;
  institutionId: string;
  recipientId: string;
  title: string;
  message: string;
  type: 'EXAM_SCHEDULED' | 'EXAM_SUBMITTED' | 'SECURITY_ALERT' | 'ANNOUNCEMENT' | 'SYSTEM';
  isRead: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AnnouncementRecord {
  id: string;
  institutionId: string;
  createdBy: string;
  creatorName?: string;
  title: string;
  content: string;
  targetRole: 'ADMIN' | 'TEACHER' | 'STUDENT' | 'ALL';
  targetDepartment: string | null;
  targetBatch: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Creates an in-platform notification.
 * Security Invariant: Strips any answer keys or credentials before saving.
 */
export async function createNotification(
  institutionId: string,
  recipientId: string,
  data: {
    title: string;
    message: string;
    type?: 'EXAM_SCHEDULED' | 'EXAM_SUBMITTED' | 'SECURITY_ALERT' | 'ANNOUNCEMENT' | 'SYSTEM';
    metadata?: Record<string, unknown>;
  },
  poolOverride?: Pool
): Promise<NotificationRecord> {
  const pool = poolOverride || getDatabasePool();
  const title = data.title.trim();
  const message = data.message.trim();
  const type = data.type || 'SYSTEM';

  if (!title || !message) {
    throw new ServiceError('Title and message are required for notification', 400);
  }

  // Sanitize metadata to never include is_correct or password keys
  const sanitizedMeta: Record<string, unknown> = {};
  if (data.metadata) {
    for (const [k, v] of Object.entries(data.metadata)) {
      if (!['is_correct', 'password', 'password_hash', 'correct_option', 'token'].includes(k.toLowerCase())) {
        sanitizedMeta[k] = v;
      }
    }
  }

  const res = await pool.query(
    `INSERT INTO notifications (institution_id, recipient_id, title, message, type, is_read, metadata)
     VALUES ($1, $2, $3, $4, $5, FALSE, $6)
     RETURNING id, institution_id, recipient_id, title, message, type, is_read, metadata, created_at`,
    [institutionId, recipientId, title, message, type, JSON.stringify(sanitizedMeta)]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    institutionId: row.institution_id,
    recipientId: row.recipient_id,
    title: row.title,
    message: row.message,
    type: row.type,
    isRead: row.is_read,
    metadata: row.metadata || {},
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/**
 * Retrieves notifications for a specific user.
 */
export async function listUserNotifications(
  institutionId: string,
  userId: string,
  filters?: { unreadOnly?: boolean; limit?: number; offset?: number },
  poolOverride?: Pool
): Promise<{ notifications: NotificationRecord[]; unreadCount: number }> {
  const pool = poolOverride || getDatabasePool();

  const unreadRes = await pool.query(
    `SELECT COUNT(*)::int AS count
     FROM notifications
     WHERE institution_id = $1 AND recipient_id = $2 AND is_read = FALSE`,
    [institutionId, userId]
  );
  const unreadCount = unreadRes.rows[0].count;

  let query = `
    SELECT id, institution_id, recipient_id, title, message, type, is_read, metadata, created_at
    FROM notifications
    WHERE institution_id = $1 AND recipient_id = $2
  `;
  const params: unknown[] = [institutionId, userId];
  let idx = 3;

  if (filters?.unreadOnly) {
    query += ` AND is_read = FALSE`;
  }

  query += ` ORDER BY created_at DESC`;

  const limit = Math.min(Math.max(filters?.limit || 50, 1), 200);
  const offset = Math.max(filters?.offset || 0, 0);

  query += ` LIMIT $${idx++} OFFSET $${idx++}`;
  params.push(limit, offset);

  const res = await pool.query(query, params);

  const notifications = res.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    recipientId: row.recipient_id,
    title: row.title,
    message: row.message,
    type: row.type,
    isRead: row.is_read,
    metadata: row.metadata || {},
    createdAt: new Date(row.created_at).toISOString(),
  }));

  return { notifications, unreadCount };
}

/**
 * Marks a specific notification as read.
 */
export async function markNotificationAsRead(
  institutionId: string,
  userId: string,
  notificationId: string,
  poolOverride?: Pool
): Promise<boolean> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `UPDATE notifications
     SET is_read = TRUE
     WHERE id = $1 AND recipient_id = $2 AND institution_id = $3
     RETURNING id`,
    [notificationId, userId, institutionId]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Marks all notifications for a user as read.
 */
export async function markAllNotificationsAsRead(
  institutionId: string,
  userId: string,
  poolOverride?: Pool
): Promise<number> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(
    `UPDATE notifications
     SET is_read = TRUE
     WHERE recipient_id = $1 AND institution_id = $2 AND is_read = FALSE
     RETURNING id`,
    [userId, institutionId]
  );
  return res.rowCount ?? 0;
}

/**
 * Dispatches exam schedule notifications to all eligible students.
 */
export async function dispatchExamScheduleNotifications(
  institutionId: string,
  examId: string,
  poolOverride?: Pool
): Promise<{ dispatchedCount: number }> {
  const pool = poolOverride || getDatabasePool();

  const examRes = await pool.query(
    `SELECT id, title, starts_at, ends_at, duration_minutes, target_department, target_batch
     FROM exams
     WHERE id = $1 AND institution_id = $2 AND status = 'PUBLISHED'`,
    [examId, institutionId]
  );

  if (examRes.rows.length === 0) {
    throw new ServiceError('Exam not found or not published', 404);
  }

  const exam = examRes.rows[0];

  // Look up eligible students
  const conditions = [`institution_id = $1`, `role = 'STUDENT'`, `status = 'ACTIVE'`];
  const params: unknown[] = [institutionId];
  let idx = 2;

  if (exam.target_department) {
    conditions.push(`department = $${idx++}`);
    params.push(exam.target_department);
  }
  if (exam.target_batch) {
    conditions.push(`batch = $${idx++}`);
    params.push(exam.target_batch);
  }

  const studentRes = await pool.query(
    `SELECT id FROM users WHERE ${conditions.join(' AND ')}`,
    params
  );

  const startStr = exam.starts_at ? new Date(exam.starts_at).toLocaleString() : 'Open';
  const title = `Exam Scheduled: ${exam.title}`;
  const message = `The examination "${exam.title}" is scheduled. Duration: ${exam.duration_minutes} minutes. Window starts: ${startStr}.`;

  let count = 0;
  for (const s of studentRes.rows) {
    await pool.query(
      `INSERT INTO notifications (institution_id, recipient_id, title, message, type, is_read, metadata)
       VALUES ($1, $2, $3, $4, 'EXAM_SCHEDULED', FALSE, $5)`,
      [institutionId, s.id, title, message, JSON.stringify({ examId: exam.id })]
    );
    count++;
  }

  return { dispatchedCount: count };
}

/**
 * Creates an institutional announcement.
 */
export async function createAnnouncement(
  institutionId: string,
  createdBy: string,
  data: {
    title: string;
    content: string;
    targetRole?: 'ADMIN' | 'TEACHER' | 'STUDENT' | 'ALL';
    targetDepartment?: string | null;
    targetBatch?: string | null;
  },
  poolOverride?: Pool
): Promise<AnnouncementRecord> {
  const pool = poolOverride || getDatabasePool();
  const title = data.title.trim();
  const content = data.content.trim();
  const targetRole = data.targetRole || 'ALL';

  if (!title || !content) {
    throw new ServiceError('Title and content are required for announcement', 400);
  }

  const res = await pool.query(
    `INSERT INTO announcements (
       institution_id, created_by, title, content, target_role, target_department, target_batch, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
     RETURNING id, institution_id, created_by, title, content, target_role, target_department, target_batch, is_active, created_at, updated_at`,
    [institutionId, createdBy, title, content, targetRole, data.targetDepartment || null, data.targetBatch || null]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    institutionId: row.institution_id,
    createdBy: row.created_by,
    title: row.title,
    content: row.content,
    targetRole: row.target_role,
    targetDepartment: row.target_department,
    targetBatch: row.target_batch,
    isActive: row.is_active,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/**
 * Lists announcements visible to a specific user based on role, department, and batch.
 */
export async function listAnnouncements(
  institutionId: string,
  user: { role: string; department?: string | null; batch?: string | null },
  poolOverride?: Pool
): Promise<AnnouncementRecord[]> {
  const pool = poolOverride || getDatabasePool();

  const query = `
    SELECT a.id, a.institution_id, a.created_by, u.name AS creator_name,
           a.title, a.content, a.target_role, a.target_department, a.target_batch,
           a.is_active, a.created_at, a.updated_at
    FROM announcements a
    JOIN users u ON u.id = a.created_by
    WHERE a.institution_id = $1
      AND a.is_active = TRUE
      AND (a.target_role = 'ALL' OR a.target_role = $2)
      AND (a.target_department IS NULL OR a.target_department = $3)
      AND (a.target_batch IS NULL OR a.target_batch = $4)
    ORDER BY a.created_at DESC
  `;

  const res = await pool.query(query, [
    institutionId,
    user.role,
    user.department || null,
    user.batch || null,
  ]);

  return res.rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    createdBy: row.created_by,
    creatorName: row.creator_name,
    title: row.title,
    content: row.content,
    targetRole: row.target_role,
    targetDepartment: row.target_department,
    targetBatch: row.target_batch,
    isActive: row.is_active,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  }));
}
