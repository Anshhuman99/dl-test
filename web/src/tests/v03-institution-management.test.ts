import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_ADMIN_A_ID,
  USER_ADMIN_B_ID,
  USER_STUDENT_A_ID,
} from '@/lib/db-schema';
import { createSession, validateSession } from '@/lib/auth';
import {
  GET as getDepartmentsHandler,
  POST as createDepartmentHandler,
} from '@/app/api/admin/departments/route';
import { DELETE as deleteDepartmentHandler } from '@/app/api/admin/departments/[id]/route';
import {
  GET as getBatchesHandler,
  POST as createBatchHandler,
} from '@/app/api/admin/batches/route';
import { DELETE as deleteBatchHandler } from '@/app/api/admin/batches/[id]/route';
import { POST as importUsersHandler } from '@/app/api/admin/users/import/route';
import { PATCH as updateStatusHandler } from '@/app/api/admin/users/[userId]/status/route';
import {
  getAdminAuditLogs,
  updateUserCohort,
  resetUserPassword,
} from '@/lib/institution-service';

describe('v0.3 Phase 1: Institution & User Management', () => {
  let pool: Pool;
  let adminTokenA: string;
  let adminTokenB: string;
  let studentTokenA: string;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    // Clean up any test-specific artifacts from prior test iterations
    await pool.query(`DELETE FROM users WHERE email IN ('rahul.s@apex.edu', 'priya.n@apex.edu', 'raman.t@apex.edu', 'valid.new.student@apex.edu')`);
    await pool.query(`DELETE FROM batches WHERE code = 'MECH-2026'`);
    await pool.query(`DELETE FROM departments WHERE code IN ('CS', 'MECH')`);

    adminTokenA = await createSession(USER_ADMIN_A_ID, pool);
    adminTokenB = await createSession(USER_ADMIN_B_ID, pool);
    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function makeReq(
    method: string,
    url: string,
    token?: string,
    body?: unknown,
    isCsv?: boolean
  ): NextRequest {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (isCsv) {
      headers['Content-Type'] = 'text/csv';
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    return new NextRequest(url, {
      method,
      headers,
      body: isCsv ? (body as string) : body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  describe('Department Management', () => {
    let createdDeptId: string;

    it('allows admin to create departments', async () => {
      const req = makeReq('POST', 'http://localhost:3000/api/admin/departments', adminTokenA, {
        code: 'CS',
        name: 'Computer Science & Engineering',
      });

      const res = await createDepartmentHandler(req);
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.department.code).toBe('CS');
      expect(data.department.name).toBe('Computer Science & Engineering');
      expect(data.department.institutionId).toBe(INSTITUTION_A_ID);
      createdDeptId = data.department.id;
    });

    it('enforces unique department codes per institution', async () => {
      const req = makeReq('POST', 'http://localhost:3000/api/admin/departments', adminTokenA, {
        code: 'CS',
        name: 'Computer Science Duplicate',
      });

      const res = await createDepartmentHandler(req);
      expect(res.status).toBe(409);
    });

    it('lists departments filtered by institution', async () => {
      const reqA = makeReq('GET', 'http://localhost:3000/api/admin/departments', adminTokenA);
      const resA = await getDepartmentsHandler(reqA);
      expect(resA.status).toBe(200);
      const dataA = await resA.json();
      expect(dataA.departments.some((d: { code: string }) => d.code === 'CS')).toBe(true);

      // Institution B sees zero departments from Institution A
      const reqB = makeReq('GET', 'http://localhost:3000/api/admin/departments', adminTokenB);
      const resB = await getDepartmentsHandler(reqB);
      expect(resB.status).toBe(200);
      const dataB = await resB.json();
      expect(dataB.departments.some((d: { code: string }) => d.code === 'CS')).toBe(false);
    });

    it('allows admin to delete a department', async () => {
      const req = makeReq(
        'DELETE',
        `http://localhost:3000/api/admin/departments/${createdDeptId}`,
        adminTokenA
      );
      const res = await deleteDepartmentHandler(req, {
        params: Promise.resolve({ id: createdDeptId }),
      });
      expect(res.status).toBe(200);
    });
  });

  describe('Batch Management', () => {
    let deptId: string;
    let batchId: string;

    beforeAll(async () => {
      await pool.query(`DELETE FROM batches WHERE code = 'MECH-2026'`);
      await pool.query(`DELETE FROM departments WHERE code = 'MECH'`);

      // Create a department for testing batches
      const reqDept = makeReq('POST', 'http://localhost:3000/api/admin/departments', adminTokenA, {
        code: 'MECH',
        name: 'Mechanical Engineering',
      });
      const resDept = await createDepartmentHandler(reqDept);
      const data = await resDept.json();
      deptId = data.department.id;
    });

    it('allows admin to create a batch associated with a department', async () => {
      const req = makeReq('POST', 'http://localhost:3000/api/admin/batches', adminTokenA, {
        code: 'MECH-2026',
        name: 'Class of 2026 (Mech)',
        departmentId: deptId,
        year: 2026,
      });

      const res = await createBatchHandler(req);
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.batch.code).toBe('MECH-2026');
      expect(data.batch.departmentId).toBe(deptId);
      batchId = data.batch.id;
    });

    it('lists batches and filters by department', async () => {
      const reqAll = makeReq('GET', 'http://localhost:3000/api/admin/batches', adminTokenA);
      const resAll = await getBatchesHandler(reqAll);
      const dataAll = await resAll.json();
      expect(dataAll.batches.some((b: { code: string }) => b.code === 'MECH-2026')).toBe(true);

      const reqFiltered = makeReq(
        'GET',
        `http://localhost:3000/api/admin/batches?departmentId=${deptId}`,
        adminTokenA
      );
      const resFiltered = await getBatchesHandler(reqFiltered);
      const dataFiltered = await resFiltered.json();
      expect(dataFiltered.batches.length).toBeGreaterThanOrEqual(1);
      expect(dataFiltered.batches[0].departmentId).toBe(deptId);
    });

    it('prevents cross-institution batch deletion', async () => {
      // Admin B tries to delete Institution A's batch
      const req = makeReq('DELETE', `http://localhost:3000/api/admin/batches/${batchId}`, adminTokenB);
      const res = await deleteBatchHandler(req, {
        params: Promise.resolve({ id: batchId }),
      });
      expect(res.status).toBe(404);
    });
  });

  describe('Bulk User Import (CSV and JSON)', () => {
    beforeAll(async () => {
      await pool.query(
        `DELETE FROM users WHERE email IN ('rahul.s@apex.edu', 'priya.n@apex.edu', 'raman.t@apex.edu', 'valid.new.student@apex.edu')`
      );
    });

    it('successfully imports students and teachers from CSV text', async () => {
      const csvData = [
        'name,email,role,department,batch,password',
        'Rahul Sharma,rahul.s@apex.edu,STUDENT,MECH,MECH-2026,Pass12345!',
        'Priya Nair,priya.n@apex.edu,STUDENT,MECH,MECH-2026,Pass12345!',
        'Dr. Raman,raman.t@apex.edu,TEACHER,MECH,,Pass12345!',
      ].join('\n');

      const req = makeReq(
        'POST',
        'http://localhost:3000/api/admin/users/import',
        adminTokenA,
        csvData,
        true
      );

      const res = await importUsersHandler(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.summary.imported).toBe(3);
      expect(data.summary.failed).toBe(0);
      expect(data.users.length).toBe(3);
      expect(data.users[0].department).toBe('MECH');
      expect(data.users[0].status).toBe('ACTIVE');
    });

    it('supports JSON payload bulk import and rejects invalid rows cleanly', async () => {
      const jsonUsers = [
        {
          name: 'Valid Student',
          email: 'valid.new.student@apex.edu',
          role: 'STUDENT',
          department: 'MECH',
          batch: 'MECH-2026',
        },
        {
          name: 'Bad Email User',
          email: 'not-an-email',
          role: 'STUDENT',
        },
      ];

      const req = makeReq('POST', 'http://localhost:3000/api/admin/users/import', adminTokenA, {
        users: jsonUsers,
        skipDuplicates: true,
      });

      const res = await importUsersHandler(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.summary.imported).toBe(1);
      expect(data.summary.failed).toBe(1);
      expect(data.errors.length).toBe(1);
      expect(data.errors[0].error).toContain('Invalid email');
    });
  });

  describe('User Account Lifecycle & Status Management', () => {
    it('suspends a user and immediately invalidates their active sessions', async () => {
      // 1. Verify student session is currently valid
      const sessionBefore = await validateSession(studentTokenA, pool);
      expect(sessionBefore).not.toBeNull();
      expect(sessionBefore?.user.id).toBe(USER_STUDENT_A_ID);

      // 2. Suspend student A
      const req = makeReq(
        'PATCH',
        `http://localhost:3000/api/admin/users/${USER_STUDENT_A_ID}/status`,
        adminTokenA,
        { status: 'SUSPENDED', reason: 'Disciplinary review' }
      );

      const res = await updateStatusHandler(req, {
        params: Promise.resolve({ userId: USER_STUDENT_A_ID }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.status).toBe('SUSPENDED');

      // 3. Verify session is now revoked
      const sessionAfter = await validateSession(studentTokenA, pool);
      expect(sessionAfter).toBeNull();

      // 4. Reactivate user for future tests
      const reqActivate = makeReq(
        'PATCH',
        `http://localhost:3000/api/admin/users/${USER_STUDENT_A_ID}/status`,
        adminTokenA,
        { status: 'ACTIVE' }
      );
      const resActivate = await updateStatusHandler(reqActivate, {
        params: Promise.resolve({ userId: USER_STUDENT_A_ID }),
      });
      expect(resActivate.status).toBe(200);
    });

    it('updates user department and batch cohort', async () => {
      const cohortRes = await updateUserCohort(
        {
          institutionId: INSTITUTION_A_ID,
          actorId: USER_ADMIN_A_ID,
          userId: USER_STUDENT_A_ID,
          department: 'MECH',
          batch: 'MECH-2026',
        },
        pool
      );

      expect(cohortRes.success).toBe(true);
      expect(cohortRes.department).toBe('MECH');
      expect(cohortRes.batch).toBe('MECH-2026');
    });

    it('resets user password and logs administrative audit event', async () => {
      const resetRes = await resetUserPassword(
        {
          institutionId: INSTITUTION_A_ID,
          actorId: USER_ADMIN_A_ID,
          userId: USER_STUDENT_A_ID,
          newPassword: 'NewSecurePass2026!',
        },
        pool
      );

      expect(resetRes.success).toBe(true);
    });
  });

  describe('Administrative Audit Logs', () => {
    it('recorded administrative actions and allows filtered audit search', async () => {
      const { logs, total } = await getAdminAuditLogs(
        {
          institutionId: INSTITUTION_A_ID,
          actorId: USER_ADMIN_A_ID,
        },
        pool
      );

      expect(total).toBeGreaterThanOrEqual(3);
      const actions = logs.map((l) => l.action);
      expect(actions).toContain('USER_STATUS_CHANGE');
      expect(actions).toContain('USER_PASSWORD_RESET');
      expect(actions).toContain('USER_BULK_IMPORT');
    });
  });
});
