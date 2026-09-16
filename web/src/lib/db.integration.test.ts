import { describe, it, expect, afterAll } from 'vitest';
import { Pool } from 'pg';
import { checkDatabaseHealth, closeDatabasePool } from './db';

describe('Integration Test: Database Connectivity and Health Check', () => {
  afterAll(async () => {
    await closeDatabasePool();
  });

  it('AT-03: executes SELECT 1 successfully given valid database credentials', async () => {
    const health = await checkDatabaseHealth();

    expect(health.healthy).toBe(true);
    expect(health.query).toBe('SELECT 1 AS health_check');
    expect(health.result).toBe(1);
    expect(typeof health.latencyMs).toBe('number');
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
    expect(health.error).toBeUndefined();
  });

  it('AT-03: returns controlled error without leaking secrets when credentials or connection fail', async () => {
    // Deliberately construct an invalid pool pointing to an unused port
    const invalidPool = new Pool({
      host: '127.0.0.1',
      port: 54329, // non-existent port
      database: 'non_existent_db',
      user: 'invalid_user',
      password: 'SuperSecretPasswordDoNotExpose',
      connectionTimeoutMillis: 1000,
    });

    try {
      const health = await checkDatabaseHealth(invalidPool);

      expect(health.healthy).toBe(false);
      expect(health.query).toBe('SELECT 1 AS health_check');
      expect(health.error).toBeDefined();

      // Ensure NO secrets, passwords, or raw host details are leaked in error
      expect(health.error).not.toContain('SuperSecretPasswordDoNotExpose');
      expect(health.error).not.toContain('invalid_user');
      expect(health.error).not.toContain('54329');

      // Ensure error is controlled
      expect(health.error).toBe('Database connection refused: server is unreachable.');
    } finally {
      await invalidPool.end().catch(() => {});
    }
  });
});
