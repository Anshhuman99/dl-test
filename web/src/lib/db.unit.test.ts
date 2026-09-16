import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { sanitizeDatabaseError, getDatabasePoolConfig } from './db';

describe('Unit Test: Database Error Sanitization and Configuration', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('sanitizeDatabaseError', () => {
    it('returns safe error on authentication failure (PostgreSQL code 28P01)', () => {
      const error = { code: '28P01', message: 'password authentication failed for user "postgres"' };
      const sanitized = sanitizeDatabaseError(error);

      expect(sanitized).toBe('Database authentication failed: invalid credentials.');
      expect(sanitized).not.toContain('postgres');
      expect(sanitized).not.toContain('28P01');
    });

    it('returns safe error on connection refused (ECONNREFUSED)', () => {
      const error = { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:5432' };
      const sanitized = sanitizeDatabaseError(error);

      expect(sanitized).toBe('Database connection refused: server is unreachable.');
      expect(sanitized).not.toContain('127.0.0.1');
    });

    it('returns safe error on non-existent database (PostgreSQL code 3D000)', () => {
      const error = { code: '3D000', message: 'database "unknown_db" does not exist' };
      const sanitized = sanitizeDatabaseError(error);

      expect(sanitized).toBe('Database catalog error: specified database does not exist.');
      expect(sanitized).not.toContain('unknown_db');
    });

    it('returns safe error on connection timeout', () => {
      const error = { code: 'ETIMEDOUT', message: 'Connection timed out after 5000ms' };
      const sanitized = sanitizeDatabaseError(error);

      expect(sanitized).toBe('Database connection timed out.');
    });

    it('does not leak connection string or passwords embedded in error message', () => {
      const sensitivePassword = 'SuperSecretPassword123!';
      const error = {
        message: `Failed connecting to postgresql://admin:${sensitivePassword}@db.internal:5432/prod`,
      };
      const sanitized = sanitizeDatabaseError(error);

      expect(sanitized).not.toContain(sensitivePassword);
      expect(sanitized).not.toContain('admin');
      expect(sanitized).not.toContain('db.internal');
      expect(sanitized).toBe('Database operation failed: service is currently unavailable or misconfigured.');
    });

    it('handles empty or non-object errors gracefully', () => {
      expect(sanitizeDatabaseError(null)).toBe('Unknown database error');
      expect(sanitizeDatabaseError(undefined)).toBe('Unknown database error');
      expect(sanitizeDatabaseError('A random string error')).toBe(
        'Database operation failed: service is currently unavailable or misconfigured.'
      );
    });
  });

  describe('getDatabasePoolConfig', () => {
    it('prioritizes DATABASE_URL if present', () => {
      process.env.DATABASE_URL = 'postgresql://custom_user:custom_pass@custom_host:5432/custom_db';
      process.env.DB_HOST = 'ignored_host';

      const config = getDatabasePoolConfig();
      expect(config.connectionString).toBe('postgresql://custom_user:custom_pass@custom_host:5432/custom_db');
      expect(config.host).toBeUndefined();
    });

    it('falls back to discrete environment variables when DATABASE_URL is unset', () => {
      delete process.env.DATABASE_URL;
      process.env.DB_HOST = 'custom_db_host';
      process.env.DB_PORT = '5433';
      process.env.DB_NAME = 'custom_db_name';
      process.env.DB_USER = 'custom_db_user';
      process.env.DB_PASSWORD = 'custom_db_password';

      const config = getDatabasePoolConfig();
      expect(config.connectionString).toBeUndefined();
      expect(config.host).toBe('custom_db_host');
      expect(config.port).toBe(5433);
      expect(config.database).toBe('custom_db_name');
      expect(config.user).toBe('custom_db_user');
      expect(config.password).toBe('custom_db_password');
    });
  });
});
