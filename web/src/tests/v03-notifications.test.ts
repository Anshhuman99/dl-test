import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_TEACHER_A_ID,
  USER_STUDENT_A_ID,
  USER_STUDENT_A2_ID,
  USER_STUDENT_B_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import {
  GET as getNotificationsHandler,
  POST as markAllReadHandler,
} from '@/app/api/notifications/route';
import { PATCH as markSingleReadHandler } from '@/app/api/notifications/[id]/route';
import {
  GET as getAnnouncementsHandler,
  POST as createAnnouncementHandler,
} from '@/app/api/announcements/route';
import { POST as notifyScheduleHandler } from '@/app/api/teacher/exams/[examId]/notify/route';
import { createNotification } from '@/lib/notification-service';

describe('v0.3 Phase 5: Notifications & Communication', () => {
  let pool: Pool;
  let teacherTokenA: string;
  let studentTokenA: string;
  let studentTokenA2: string;
  let studentTokenB: string;
  const publishedExamId = 'a0000000-0000-0000-0000-000000000102'; // Apex General Science Exam

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);
    studentTokenA2 = await createSession(USER_STUDENT_A2_ID, pool);
    studentTokenB = await createSession(USER_STUDENT_B_ID, pool);

    await pool.query(`UPDATE users SET department = 'ELECTRICAL', batch = 'ELEC-2026' WHERE id = $1`, [
      USER_STUDENT_A_ID,
    ]);
    await pool.query(`UPDATE users SET department = 'CIVIL', batch = 'CIVIL-2026' WHERE id = $1`, [
      USER_STUDENT_A2_ID,
    ]);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function makeReq(
    method: string,
    url: string,
    token?: string,
    body?: unknown
  ): NextRequest {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  describe('In-Platform User Notifications', () => {
    let notifId: string;

    it('creates and lists notifications for a user with unread counter', async () => {
      const created = await createNotification(
        INSTITUTION_A_ID,
        USER_STUDENT_A_ID,
        {
          title: 'System Maintenance Window',
          message: 'The platform will undergo maintenance this Sunday at 02:00 AM UTC.',
          type: 'SYSTEM',
          metadata: { window: '2h', is_correct: true }, // is_correct should be automatically stripped
        },
        pool
      );

      notifId = created.id;
      expect(created.title).toBe('System Maintenance Window');
      expect(created.metadata.is_correct).toBeUndefined(); // Security invariant: stripped!

      const req = makeReq('GET', 'http://localhost:3000/api/notifications', studentTokenA);
      const res = await getNotificationsHandler(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.unreadCount).toBeGreaterThanOrEqual(1);
      expect(data.notifications.some((n: { id: string }) => n.id === notifId)).toBe(true);
    });

    it('marks a single notification as read', async () => {
      const req = makeReq(
        'PATCH',
        `http://localhost:3000/api/notifications/${notifId}`,
        studentTokenA
      );

      const res = await markSingleReadHandler(req, {
        params: Promise.resolve({ id: notifId }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
    });

    it('marks all remaining notifications as read', async () => {
      // Add another unread notification
      await createNotification(
        INSTITUTION_A_ID,
        USER_STUDENT_A_ID,
        { title: 'Notice 2', message: 'Test message 2' },
        pool
      );

      const req = makeReq('POST', 'http://localhost:3000/api/notifications', studentTokenA);
      const res = await markAllReadHandler(req);
      expect(res.status).toBe(200);

      // Verify unread count is now 0
      const reqCheck = makeReq('GET', 'http://localhost:3000/api/notifications?unreadOnly=true', studentTokenA);
      const resCheck = await getNotificationsHandler(reqCheck);
      const dataCheck = await resCheck.json();
      expect(dataCheck.notifications.length).toBe(0);
    });
  });

  describe('Exam Schedule Notification Dispatch', () => {
    it('dispatches notifications to eligible candidates when exam is scheduled', async () => {
      await pool.query(
        `UPDATE exams SET target_department = 'ELECTRICAL', target_batch = 'ELEC-2026' WHERE id = $1`,
        [publishedExamId]
      );

      const req = makeReq(
        'POST',
        `http://localhost:3000/api/teacher/exams/${publishedExamId}/notify`,
        teacherTokenA
      );

      const res = await notifyScheduleHandler(req, {
        params: Promise.resolve({ examId: publishedExamId }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.dispatched).toBeGreaterThanOrEqual(1);

      // Student A receives notification without answer key leaks
      const reqNotifs = makeReq('GET', 'http://localhost:3000/api/notifications', studentTokenA);
      const resNotifs = await getNotificationsHandler(reqNotifs);
      const dataNotifs = await resNotifs.json();

      const scheduleNotif = dataNotifs.notifications.find(
        (n: { type: string }) => n.type === 'EXAM_SCHEDULED'
      );
      expect(scheduleNotif).toBeDefined();
      expect(scheduleNotif.message).toContain('Apex General Science Exam');
      expect(scheduleNotif.message).not.toContain('H2O'); // Answer key not exposed!
    });
  });

  describe('Institutional Announcements & Cohort Visibility', () => {
    it('creates announcement targeted to a specific department', async () => {
      const req = makeReq('POST', 'http://localhost:3000/api/announcements', teacherTokenA, {
        title: 'Electrical Engineering Lab Schedule Change',
        content: 'All EE practicals for Batch 2026 are shifted to Lab 204.',
        targetRole: 'STUDENT',
        targetDepartment: 'ELECTRICAL',
      });

      const res = await createAnnouncementHandler(req);
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.announcement.title).toBe('Electrical Engineering Lab Schedule Change');
    });

    it('displays targeted announcement only to matching candidates', async () => {
      // Electrical Student A can see it
      const reqA = makeReq('GET', 'http://localhost:3000/api/announcements', studentTokenA);
      const resA = await getAnnouncementsHandler(reqA);
      const dataA = await resA.json();
      expect(dataA.announcements.some((a: { title: string }) => a.title.includes('Electrical'))).toBe(true);

      // Civil Student A2 CANNOT see Electrical announcement
      const reqA2 = makeReq('GET', 'http://localhost:3000/api/announcements', studentTokenA2);
      const resA2 = await getAnnouncementsHandler(reqA2);
      const dataA2 = await resA2.json();
      expect(dataA2.announcements.some((a: { title: string }) => a.title.includes('Electrical'))).toBe(false);
    });

    it('enforces tenant isolation: Institution B student sees zero announcements from Institution A', async () => {
      const reqB = makeReq('GET', 'http://localhost:3000/api/announcements', studentTokenB);
      const resB = await getAnnouncementsHandler(reqB);
      const dataB = await resB.json();
      expect(dataB.announcements.some((a: { title: string }) => a.title.includes('Electrical'))).toBe(false);
    });
  });
});
