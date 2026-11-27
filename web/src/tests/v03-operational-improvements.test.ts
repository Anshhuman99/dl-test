import { version } from '../../package.json';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_A_ID,
  USER_ADMIN_A_ID,
  USER_ADMIN_B_ID,
  USER_TEACHER_A_ID,
  USER_STUDENT_A_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import { GET as getHealthHandler } from '@/app/api/health/route';
import { GET as getAuditLogsHandler } from '@/app/api/admin/audit-logs/route';
import { logAdminAction } from '@/lib/institution-service';

describe('v0.3 Phase 6: Operational Improvements', () => {
  let pool: Pool;
  let adminTokenA: string;
  let adminTokenB: string;
  let teacherTokenA: string;
  let studentTokenA: string;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    adminTokenA = await createSession(USER_ADMIN_A_ID, pool);
    adminTokenB = await createSession(USER_ADMIN_B_ID, pool);
    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    studentTokenA = await createSession(USER_STUDENT_A_ID, pool);

    // Seed audit logs for testing
    await logAdminAction(
      {
        institutionId: INSTITUTION_A_ID,
        actorId: USER_ADMIN_A_ID,
        action: 'SYSTEM_SETTINGS_UPDATE',
        targetType: 'SYSTEM',
        details: { maxUploadMb: 50 },
      },
      pool
    );

    await logAdminAction(
      {
        institutionId: INSTITUTION_A_ID,
        actorId: USER_ADMIN_A_ID,
        action: 'DEPARTMENT_CREATE',
        targetType: 'DEPARTMENT',
        targetId: 'dep-101',
        details: { code: 'BIO', name: 'Biotechnology' },
      },
      pool
    );
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function makeReq(
    method: string,
    url: string,
    token?: string
  ): NextRequest {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    return new NextRequest(url, { method, headers });
  }

  describe('Enhanced Service Health & Diagnostic Telemetry', () => {
    it('reports database latency, pool counters, and memory utilization', async () => {
      const response = await getHealthHandler(new NextRequest('http://localhost/api/health'));
      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.status).toBe('ok');
      expect(data.version).toBe(version);
      expect(data.database.status).toBe('connected');
      expect(typeof data.database.latencyMs).toBe('number');
      expect(data.database.latencyMs).toBeGreaterThanOrEqual(0);

      expect(data.pool).toBeDefined();
      expect(typeof data.pool.totalCount).toBe('number');
      expect(typeof data.pool.idleCount).toBe('number');

      expect(data.system).toBeDefined();
      expect(data.system.heapUsedMb).toBeGreaterThan(0);
      expect(data.system.uptimeSec).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Administrative Audit Search & Filtering', () => {
    it('allows admin to search audit logs by action and targetType', async () => {
      const req = makeReq(
        'GET',
        'http://localhost:3000/api/admin/audit-logs?action=DEPARTMENT_CREATE',
        adminTokenA
      );

      const res = await getAuditLogsHandler(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.logs.length).toBeGreaterThanOrEqual(1);
      expect(data.logs[0].action).toBe('DEPARTMENT_CREATE');
      expect(data.logs[0].targetType).toBe('DEPARTMENT');
    });

    it('rejects audit log queries from non-admin users with 403 Forbidden', async () => {
      const reqTeacher = makeReq('GET', 'http://localhost:3000/api/admin/audit-logs', teacherTokenA);
      const resTeacher = await getAuditLogsHandler(reqTeacher);
      expect(resTeacher.status).toBe(403);

      const reqStudent = makeReq('GET', 'http://localhost:3000/api/admin/audit-logs', studentTokenA);
      const resStudent = await getAuditLogsHandler(reqStudent);
      expect(resStudent.status).toBe(403);
    });

    it('enforces multi-tenant isolation on administrative audit searches', async () => {
      // Admin from Institution B searches audit logs
      const reqB = makeReq(
        'GET',
        'http://localhost:3000/api/admin/audit-logs?action=SYSTEM_SETTINGS_UPDATE',
        adminTokenB
      );

      const resB = await getAuditLogsHandler(reqB);
      expect(resB.status).toBe(200);
      const dataB = await resB.json();
      // Should find 0 logs from Institution A
      expect(dataB.logs.length).toBe(0);
    });
  });
});
