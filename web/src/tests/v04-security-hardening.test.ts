import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  INSTITUTION_B_ID,
  USER_ADMIN_A_ID,
} from '@/lib/db-schema';
import { createSession, validateSession, revokeSession } from '@/lib/auth';
import { RateLimiter, getRateLimiter } from '@/lib/rate-limit';
import {
  isValidUuid,
  sanitizeText,
  parseBoundedInt,
  validateBiometricPayload,
} from '@/lib/validation';
import { POST as loginHandler } from '@/app/api/auth/login/route';
import { getExamById } from '@/lib/cbt-service';

describe('v0.4 Phase 3: Security Hardening & Abuse Prevention', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  describe('Sliding-Window Rate Limiting Engine', () => {
    it('permits requests within allowed threshold and tracks remaining balance', () => {
      const limiter = new RateLimiter();
      const key = 'test-client-1';
      const limit = 5;
      const windowMs = 5000;

      for (let i = 1; i <= 5; i++) {
        const res = limiter.check(key, limit, windowMs);
        expect(res.allowed).toBe(true);
        expect(res.remaining).toBe(limit - i);
      }

      // 6th request must be rejected
      const blocked = limiter.check(key, limit, windowMs);
      expect(blocked.allowed).toBe(false);
      expect(blocked.remaining).toBe(0);
      expect(blocked.resetMs).toBeGreaterThan(0);

      limiter.destroy();
    });

    it('resets rate limit balance upon explicit reset invocation', () => {
      const limiter = new RateLimiter();
      const key = 'test-client-2';

      for (let i = 0; i < 3; i++) {
        limiter.check(key, 3, 5000);
      }
      expect(limiter.check(key, 3, 5000).allowed).toBe(false);

      limiter.reset(key);
      expect(limiter.check(key, 3, 5000).allowed).toBe(true);

      limiter.destroy();
    });
  });

  describe('Authentication Rate Limiting & Brute-Force Protection', () => {
    it('returns HTTP 429 when login threshold is exceeded by malicious client', async () => {
      const clientIp = '198.51.100.42';
      const rateLimiter = getRateLimiter();
      rateLimiter.reset(`login:${clientIp}`);

      // Attempt 10 failed logins
      for (let i = 0; i < 10; i++) {
        const req = new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': clientIp,
          },
          body: JSON.stringify({ email: 'admin_a@apex.edu', password: 'WrongPassword!' }),
        });
        const res = await loginHandler(req);
        expect(res.status).toBe(401);
      }

      // 11th request must be throttled with HTTP 429 Too Many Requests
      const throttledReq = new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': clientIp,
        },
        body: JSON.stringify({ email: 'admin_a@apex.edu', password: 'WrongPassword!' }),
      });
      const throttledRes = await loginHandler(throttledReq);
      expect(throttledRes.status).toBe(429);

      const body = await throttledRes.json();
      expect(body.error).toContain('Too many login attempts');
      expect(throttledRes.headers.get('Retry-After')).toBeDefined();

      // Clean up rate limit key
      rateLimiter.reset(`login:${clientIp}`);
    });
  });

  describe('Biometric Payload Defensive Validation', () => {
    it('validates a legitimate base64 facial snapshot', () => {
      // 100-byte valid base64 payload
      const validPayload = 'data:image/jpeg;base64,' + Buffer.alloc(128, 0x5a).toString('base64');
      const res = validateBiometricPayload(validPayload);
      expect(res.valid).toBe(true);
      expect(res.byteLength).toBe(128);
    });

    it('rejects oversized biometric payloads to prevent memory DoS', () => {
      // Generate a synthetic payload exceeding 2MB
      const oversized = Buffer.alloc(2.5 * 1024 * 1024, 0x41).toString('base64');
      const res = validateBiometricPayload(oversized, 2 * 1024 * 1024);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('exceeds maximum allowed size');
    });

    it('rejects malicious payloads with embedded script or control tags', () => {
      const malicious = '<script>alert("xss")</script>';
      const res = validateBiometricPayload(malicious);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('prohibited control characters or script tokens');
    });

    it('rejects empty or truncated biometric payloads', () => {
      expect(validateBiometricPayload('').valid).toBe(false);
      expect(validateBiometricPayload('data:image/jpeg;base64,AAAA').valid).toBe(false); // < 64 bytes
    });
  });

  describe('Defensive Input Sanitization & Bounds Checking', () => {
    it('distinguishes authentic RFC 4122 UUIDs from SQL injection attempts', () => {
      expect(isValidUuid('a0000000-0000-0000-0000-000000000001')).toBe(true);
      expect(isValidUuid('9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d')).toBe(true);

      // SQL injection strings disguised as IDs
      expect(isValidUuid("1' OR '1'='1")).toBe(false);
      expect(isValidUuid('; DROP TABLE users; --')).toBe(false);
      expect(isValidUuid('invalid-uuid-string')).toBe(false);
      expect(isValidUuid(null)).toBe(false);
      expect(isValidUuid(undefined)).toBe(false);
    });

    it('sanitizes text by stripping null bytes and dangerous control characters', () => {
      const dirty = 'Exam Instructions\x00 with null bytes\x07 and control chars';
      const clean = sanitizeText(dirty);
      expect(clean).toBe('Exam Instructions with null bytes and control chars');
      expect(clean).not.toContain('\x00');
    });

    it('parses and clamps bounded integers safely', () => {
      expect(parseBoundedInt('50', 1, 100, 10)).toBe(50);
      expect(parseBoundedInt(150, 1, 100, 10)).toBe(100);
      expect(parseBoundedInt(-10, 1, 100, 10)).toBe(1);
      expect(parseBoundedInt('invalid', 1, 100, 10)).toBe(10);
    });
  });

  describe('Multi-Tenant Boundary Enforcement & Anti-IDOR Verification', () => {
    it('returns null/404 when querying an exam using a different tenant ID', async () => {
      // Institution A exam accessed under Institution B tenant context
      const examAId = 'a0000000-0000-0000-0000-000000000101';
      const crossTenantResult = await getExamById(examAId, INSTITUTION_B_ID);
      expect(crossTenantResult).toBeNull();
    });
  });

  describe('Session Hardening & Immediate Revocation', () => {
    it('invalidates a session immediately upon revocation', async () => {
      const token = await createSession(USER_ADMIN_A_ID, pool);
      const activeSession = await validateSession(token, pool);
      expect(activeSession).toBeDefined();
      expect(activeSession?.user.id).toBe(USER_ADMIN_A_ID);

      await revokeSession(token, pool);
      const revokedSession = await validateSession(token, pool);
      expect(revokedSession).toBeNull();
    });
  });
});
