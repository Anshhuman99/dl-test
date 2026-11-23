import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  INSTITUTION_B_ID,
  USER_STUDENT_A_ID,
  USER_STUDENT_B_ID,
} from '@/lib/db-schema';

// Import Route Handlers
import { POST as loginHandler } from '@/app/api/auth/login/route';
import { POST as logoutHandler } from '@/app/api/auth/logout/route';
import { GET as meHandler } from '@/app/api/auth/me/route';
import { GET as teacherStudentsHandler } from '@/app/api/teacher/students/route';
import { GET as adminOverviewHandler } from '@/app/api/admin/overview/route';
import { GET as adminUsersGetHandler, POST as adminUsersPostHandler } from '@/app/api/admin/users/route';
import { GET as studentGetHandler, PATCH as studentPatchHandler } from '@/app/api/students/[id]/route';

describe('Phase 02 Acceptance Tests: Auth & Institution Isolation', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

interface LoginResponseData {
  success?: boolean;
  user?: {
    id: string;
    institutionId: string;
    email: string;
    name: string;
    role: string;
  };
  institution?: {
    id: string;
    name: string;
    slug: string;
  };
  token?: string;
  dashboardUrl?: string;
  error?: string;
}

// Helper to authenticate and return session token
async function login(
  email: string,
  password: string = 'Password123!'
): Promise<{ token: string; res: Response; data: LoginResponseData }> {
  const req = new Request('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const res = await loginHandler(req);
  const data = (await res.json()) as LoginResponseData;
  return { token: res.headers.get('set-cookie')?.match(/(?:^|,\s*)di_session=([^;]+)/)?.[1] || '', res, data };
}

  // Helper to create authenticated Request
  function authRequest(
    url: string,
    token: string,
    method: string = 'GET',
    body?: Record<string, unknown>
  ): Request {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (body) {
      headers['Content-Type'] = 'application/json';
    }
    return new Request(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  // --------------------------------------------------------------------------
  // AT-01: Login
  // --------------------------------------------------------------------------
  describe('AT-01: Login', () => {
    it('migrates legacy session IDs without exposing the token and can be rerun', async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('CREATE TEMP TABLE sessions (id varchar(128) PRIMARY KEY) ON COMMIT DROP');
        const raw = 'ab'.repeat(32);
        await client.query('INSERT INTO sessions (id) VALUES ($1)', [raw]);
        const sql = readFileSync(resolve(process.cwd(), '../database/migrations/013_hash_session_tokens.sql'), 'utf8');
        await client.query(sql);
        await client.query(sql);
        const rows = await client.query('SELECT id FROM sessions');
        expect(rows.rows).toEqual([{ id: `sha256:${createHash('sha256').update(raw).digest('hex')}` }]);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });
    it('creates authenticated session and returns correct dashboard for valid credentials', async () => {
      // 1. Admin A
      const adminLogin = await login('admin_a@apex.edu');
      expect(adminLogin.res.status).toBe(200);
      expect(adminLogin.data.success).toBe(true);
      expect(adminLogin.data.user?.role).toBe('ADMIN');
      expect(adminLogin.data.dashboardUrl).toBe('/dashboard/admin');
      expect(typeof adminLogin.token).toBe('string');
      expect(adminLogin.token.length).toBe(64);
      expect(adminLogin.data.token).toBeUndefined();
      const storedId = `sha256:${createHash('sha256').update(adminLogin.token).digest('hex')}`;
      const sessions = await pool.query('SELECT id FROM sessions WHERE id = ANY($1::text[])', [[adminLogin.token, storedId]]);
      expect(sessions.rows.map(row => row.id)).toEqual([storedId]);
      const me = await meHandler(authRequest('http://localhost:3000/api/auth/me', adminLogin.token));
      expect((await me.json()).session.id).toBeUndefined();

      // 2. Teacher A
      const teacherLogin = await login('teacher_a@apex.edu');
      expect(teacherLogin.res.status).toBe(200);
      expect(teacherLogin.data.user?.role).toBe('TEACHER');
      expect(teacherLogin.data.dashboardUrl).toBe('/dashboard/teacher');

      // 3. Student A
      const studentLogin = await login('student_a@apex.edu');
      expect(studentLogin.res.status).toBe(200);
      expect(studentLogin.data.user?.role).toBe('STUDENT');
      expect(studentLogin.data.dashboardUrl).toBe('/dashboard/student');
    });

    it('rejects invalid password and creates no session', async () => {
      const failed = await login('admin_a@apex.edu', 'WrongPassword123!');
      expect(failed.res.status).toBe(401);
      expect(failed.data.token).toBeUndefined();
      expect(failed.data.error).toBe('Invalid email or password');
    });

    it('invalidates the previous credential after successful reauthentication', async () => {
      const first = await login('student_a@apex.edu');
      const res = await loginHandler(new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `di_session=${first.token}` },
        body: JSON.stringify({ email: 'student_a@apex.edu', password: 'Password123!' }),
      }));
      const replacement = res.headers.get('set-cookie')?.match(/di_session=([^;]+)/)?.[1] || '';
      expect(res.status).toBe(200);
      expect(replacement).not.toBe(first.token);
      expect((await meHandler(authRequest('http://localhost:3000/api/auth/me', first.token))).status).toBe(401);
      expect((await meHandler(authRequest('http://localhost:3000/api/auth/me', replacement))).status).toBe(200);
    });

    it('rejects non-existent email and creates no session', async () => {
      const failed = await login('ghost@unknown.edu', 'Password123!');
      expect(failed.res.status).toBe(401);
      expect(failed.data.token).toBeUndefined();
    });
  });

  // --------------------------------------------------------------------------
  // AT-02: Student cannot access teacher API
  // --------------------------------------------------------------------------
  describe('AT-02: Role Access Control — Teacher Endpoint Protection', () => {
    it('returns 403 Forbidden when STUDENT calls /api/teacher/students directly', async () => {
      const { token: studentToken } = await login('student_a@apex.edu');
      const req = authRequest('http://localhost:3000/api/teacher/students', studentToken);

      const res = await teacherStudentsHandler(req);
      expect(res.status).toBe(403);

      const data = await res.json();
      expect(data.error).toContain('Forbidden');
      expect(data.currentRole).toBe('STUDENT');
    });

    it('returns 401 Unauthorized when unauthenticated client calls /api/teacher/students', async () => {
      const req = new Request('http://localhost:3000/api/teacher/students', { method: 'GET' });
      const res = await teacherStudentsHandler(req);
      expect(res.status).toBe(401);
    });

    it('returns 200 OK when TEACHER calls /api/teacher/students', async () => {
      const { token: teacherToken } = await login('teacher_a@apex.edu');
      const req = authRequest('http://localhost:3000/api/teacher/students', teacherToken);

      const res = await teacherStudentsHandler(req);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(Array.isArray(data.students)).toBe(true);
      expect(data.institution.id).toBe(INSTITUTION_A_ID);
      // All returned students must belong to Institution A
      for (const s of data.students) {
        expect(s.institutionId).toBe(INSTITUTION_A_ID);
        expect(s.role).toBe('STUDENT');
      }
    });
  });

  // --------------------------------------------------------------------------
  // AT-03: Student cannot access admin API
  // --------------------------------------------------------------------------
  describe('AT-03: Role Access Control — Admin Endpoint Protection', () => {
    it('returns 403 Forbidden when STUDENT calls /api/admin/overview', async () => {
      const { token: studentToken } = await login('student_a@apex.edu');
      const req = authRequest('http://localhost:3000/api/admin/overview', studentToken);

      const res = await adminOverviewHandler(req);
      expect(res.status).toBe(403);
    });

    it('returns 403 Forbidden when STUDENT calls /api/admin/users', async () => {
      const { token: studentToken } = await login('student_a@apex.edu');
      const req = authRequest('http://localhost:3000/api/admin/users', studentToken);

      const res = await adminUsersGetHandler(req);
      expect(res.status).toBe(403);
    });

    it('returns 403 Forbidden when TEACHER calls /api/admin/overview', async () => {
      const { token: teacherToken } = await login('teacher_a@apex.edu');
      const req = authRequest('http://localhost:3000/api/admin/overview', teacherToken);

      const res = await adminOverviewHandler(req);
      expect(res.status).toBe(403);
    });

    it('returns 200 OK when ADMIN calls /api/admin/overview', async () => {
      const { token: adminToken } = await login('admin_a@apex.edu');
      const req = authRequest('http://localhost:3000/api/admin/overview', adminToken);

      const res = await adminOverviewHandler(req);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.institution.id).toBe(INSTITUTION_A_ID);
      expect(data.stats.ADMIN).toBeGreaterThanOrEqual(1);
      expect(data.stats.STUDENT).toBeGreaterThanOrEqual(2);
    });
  });

  // --------------------------------------------------------------------------
  // AT-04 & AT-05: Cross-Institution Access & Direct ID Manipulation
  // --------------------------------------------------------------------------
  describe('AT-04 & AT-05: Multi-Institution Isolation & ID Tampering Protection', () => {
    it('Teacher A requesting Student B data directly returns 404 without leaking data (AT-04)', async () => {
      const { token: teacherAToken } = await login('teacher_a@apex.edu');

      // Direct API request for Student B (from Institution B)
      const req = authRequest(`http://localhost:3000/api/students/${USER_STUDENT_B_ID}`, teacherAToken);
      const res = await studentGetHandler(req, { params: Promise.resolve({ id: USER_STUDENT_B_ID }) });

      // Must be 404 (or 403) and must NOT return Student B's data
      expect(res.status).toBe(404);
      const data = await res.json();
      expect(data.student).toBeUndefined();
      expect(data.error).toBe('Student not found');
    });

    it('Teacher A requesting Student A data returns 200 with student details', async () => {
      const { token: teacherAToken } = await login('teacher_a@apex.edu');

      const req = authRequest(`http://localhost:3000/api/students/${USER_STUDENT_A_ID}`, teacherAToken);
      const res = await studentGetHandler(req, { params: Promise.resolve({ id: USER_STUDENT_A_ID }) });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.student.id).toBe(USER_STUDENT_A_ID);
      expect(data.student.institutionId).toBe(INSTITUTION_A_ID);
    });

    it('Teacher B requesting Student A data returns 404 without leaking data', async () => {
      const { token: teacherBToken } = await login('teacher_b@beacon.edu');

      const req = authRequest(`http://localhost:3000/api/students/${USER_STUDENT_A_ID}`, teacherBToken);
      const res = await studentGetHandler(req, { params: Promise.resolve({ id: USER_STUDENT_A_ID }) });

      expect(res.status).toBe(404);
      const data = await res.json();
      expect(data.student).toBeUndefined();
    });

    it('Direct ID manipulation via PATCH is denied and causes no modification (AT-05)', async () => {
      const { token: teacherAToken } = await login('teacher_a@apex.edu');

      // Attempt to modify Student B's name using Teacher A's session
      const req = authRequest(
        `http://localhost:3000/api/students/${USER_STUDENT_B_ID}`,
        teacherAToken,
        'PATCH',
        { name: 'Hacked Student Name' }
      );

      const res = await studentPatchHandler(req, { params: Promise.resolve({ id: USER_STUDENT_B_ID }) });
      expect(res.status).toBe(404);

      // Verify in DB that Student B was NOT modified
      const checkDb = await pool.query('SELECT name FROM users WHERE id = $1', [USER_STUDENT_B_ID]);
      expect(checkDb.rows[0].name).not.toBe('Hacked Student Name');
      expect(checkDb.rows[0].name).toBe('Bob Student (Beacon)');
    });

    it('Student A cannot access Student A2 (another student in same institution)', async () => {
      const { token: studentAToken } = await login('student_a@apex.edu');
      const USER_STUDENT_A2_ID = 'a0000000-0000-0000-0000-000000000014';

      const req = authRequest(`http://localhost:3000/api/students/${USER_STUDENT_A2_ID}`, studentAToken);
      const res = await studentGetHandler(req, { params: Promise.resolve({ id: USER_STUDENT_A2_ID }) });

      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain('Forbidden');
    });
  });

  // --------------------------------------------------------------------------
  // AT-06: Session Invalidation
  // --------------------------------------------------------------------------
  describe('AT-06: Session Invalidation & Logout', () => {
    it('revokes session on logout and rejects subsequent requests using that session', async () => {
      // 1. Log in
      const { token } = await login('teacher_a@apex.edu');

      // 2. Verify token works against protected route
      const checkReq1 = authRequest('http://localhost:3000/api/auth/me', token);
      const checkRes1 = await meHandler(checkReq1);
      expect(checkRes1.status).toBe(200);

      // 3. Perform logout
      const logoutReq = authRequest('http://localhost:3000/api/auth/logout', token, 'POST');
      const logoutRes = await logoutHandler(logoutReq);
      expect(logoutRes.status).toBe(200);

      // 4. Attempt to reuse revoked session token
      const checkReq2 = authRequest('http://localhost:3000/api/auth/me', token);
      const checkRes2 = await meHandler(checkReq2);
      expect(checkRes2.status).toBe(401);
      const data2 = await checkRes2.json();
      expect(data2.error).toContain('Unauthorized');
    });
  });

  // --------------------------------------------------------------------------
  // AT-07: Role & Privilege Escalation Protection
  // --------------------------------------------------------------------------
  describe('AT-07: Role Manipulation and Privilege Escalation Resistance', () => {
    it('strictly rejects attempt by student to escalate role to ADMIN via body modification', async () => {
      const { token: studentToken } = await login('student_a@apex.edu');

      const tamperReq = authRequest(
        `http://localhost:3000/api/students/${USER_STUDENT_A_ID}`,
        studentToken,
        'PATCH',
        {
          name: 'Alice Legit Name',
          role: 'ADMIN', // Malicious attempt to escalate privilege
        }
      );

      const res = await studentPatchHandler(tamperReq, { params: Promise.resolve({ id: USER_STUDENT_A_ID }) });
      expect(res.status).toBe(403);

      const data = await res.json();
      expect(data.error).toContain('Role manipulation');

      // Verify in DB that role remains STUDENT
      const dbCheck = await pool.query('SELECT role FROM users WHERE id = $1', [USER_STUDENT_A_ID]);
      expect(dbCheck.rows[0].role).toBe('STUDENT');
    });

    it('strictly rejects tenant reassignment attempt in student update', async () => {
      const { token: studentToken } = await login('student_a@apex.edu');

      const tamperReq = authRequest(
        `http://localhost:3000/api/students/${USER_STUDENT_A_ID}`,
        studentToken,
        'PATCH',
        {
          institution_id: INSTITUTION_B_ID, // Malicious tenant switch
        }
      );

      const res = await studentPatchHandler(tamperReq, { params: Promise.resolve({ id: USER_STUDENT_A_ID }) });
      expect(res.status).toBe(403);

      // Verify in DB that institution_id remains unchanged
      const dbCheck = await pool.query('SELECT institution_id FROM users WHERE id = $1', [USER_STUDENT_A_ID]);
      expect(dbCheck.rows[0].institution_id).toBe(INSTITUTION_A_ID);
    });

    it('Admin creating a user has tenant strictly enforced server-side even if body specifies another tenant', async () => {
      const { token: adminAToken } = await login('admin_a@apex.edu');

      const createReq = authRequest('http://localhost:3000/api/admin/users', adminAToken, 'POST', {
        email: `new_user_${Date.now()}@apex.edu`,
        name: 'Scoped User',
        password: 'Password123!',
        role: 'TEACHER',
        institution_id: INSTITUTION_B_ID, // Maliciously trying to create user in Tenant B
      });

      const res = await adminUsersPostHandler(createReq);
      expect(res.status).toBe(201);

      const data = await res.json();
      // Server must enforce Admin A's institution, ignoring the malicious institution_id in body
      expect(data.user.institutionId).toBe(INSTITUTION_A_ID);
      expect(data.user.institutionId).not.toBe(INSTITUTION_B_ID);

      // Verify in database
      const dbCheck = await pool.query('SELECT institution_id FROM users WHERE id = $1', [data.user.id]);
      expect(dbCheck.rows[0].institution_id).toBe(INSTITUTION_A_ID);
    });
  });
});
