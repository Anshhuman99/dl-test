import { Pool } from 'pg';
import type { PoolConfig } from 'pg';

export interface DatabaseHealthResult {
  healthy: boolean;
  query: string;
  result?: number;
  latencyMs?: number;
  error?: string;
}

/**
 * Sanitizes database errors so that internal stack traces, passwords,
 * usernames, and connection strings are never exposed to clients.
 */
export function sanitizeDatabaseError(error: unknown): string {
  if (!error) {
    return 'Unknown database error';
  }

  const err = error as Record<string, unknown>;
  const code = typeof err.code === 'string' ? err.code : '';
  const rawMessage = typeof err.message === 'string' ? err.message : String(error);

  // Check for known PostgreSQL error codes
  if (code === '28P01' || code === '28000') {
    return 'Database authentication failed: invalid credentials.';
  }
  if (code === '3D000') {
    return 'Database catalog error: specified database does not exist.';
  }
  if (code === 'ECONNREFUSED') {
    return 'Database connection refused: server is unreachable.';
  }
  if (code === 'ETIMEDOUT' || code === 'CONNECT_TIMEOUT') {
    return 'Database connection timed out.';
  }
  if (code === 'ENOTFOUND') {
    return 'Database host not found: check network or hostname.';
  }
  if (code.startsWith('57P')) {
    return 'Database service temporarily unavailable.';
  }

  // Check common error keywords in message
  const lowerMessage = rawMessage.toLowerCase();
  if (lowerMessage.includes('password authentication failed')) {
    return 'Database authentication failed: invalid credentials.';
  }
  if (lowerMessage.includes('connect econnrefused')) {
    return 'Database connection refused: server is unreachable.';
  }
  if (lowerMessage.includes('database') && lowerMessage.includes('does not exist')) {
    return 'Database catalog error: specified database does not exist.';
  }
  if (lowerMessage.includes('timeout')) {
    return 'Database connection timed out.';
  }

  // Default safe controlled message
  return 'Database operation failed: service is currently unavailable or misconfigured.';
}

/**
 * Reads database credentials strictly from environment variables.
 */
export function getDatabasePoolConfig(): PoolConfig {
  const databaseUrl = process.env.DATABASE_URL;

  if (databaseUrl && databaseUrl.trim().length > 0) {
    return {
      connectionString: databaseUrl,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      max: 10,
    };
  }

  const host = process.env.DB_HOST || 'localhost';
  const port = parseInt(process.env.DB_PORT || '5432', 10);
  const database = process.env.DB_NAME || 'di_test';
  const user = process.env.DB_USER || 'postgres';
  const password = process.env.DB_PASSWORD || '';
  const ssl = process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false;

  return {
    host,
    port,
    database,
    user,
    password,
    ssl,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    max: 10,
  };
}

// Global caching for Next.js hot-reload development
declare global {
  var __diTestPgPool: Pool | undefined;
}

export function getDatabasePool(): Pool {
  if (process.env.NODE_ENV === 'production') {
    return new Pool(getDatabasePoolConfig());
  }

  if (!globalThis.__diTestPgPool) {
    globalThis.__diTestPgPool = new Pool(getDatabasePoolConfig());
  }

  return globalThis.__diTestPgPool;
}

/**
 * Executes a trivial health check query: SELECT 1
 * Returns structured result without exposing secrets on error.
 */
export async function checkDatabaseHealth(poolOverride?: Pool): Promise<DatabaseHealthResult> {
  const query = 'SELECT 1 AS health_check';
  const startTime = Date.now();
  const pool = poolOverride || getDatabasePool();

  try {
    const client = await pool.connect();
    try {
      const res = await client.query(query);
      const latencyMs = Date.now() - startTime;
      const resultVal = res.rows.length > 0 ? Number(res.rows[0].health_check) : 1;

      return {
        healthy: true,
        query,
        result: resultVal,
        latencyMs,
      };
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    const sanitizedMsg = sanitizeDatabaseError(err);
    return {
      healthy: false,
      query,
      error: sanitizedMsg,
    };
  }
}

/**
 * Closes pool connections (used in tests or graceful shutdown)
 */
export async function closeDatabasePool(): Promise<void> {
  if (globalThis.__diTestPgPool) {
    await globalThis.__diTestPgPool.end();
    globalThis.__diTestPgPool = undefined;
  }
}

/**
 * Executes a parameterized SQL query against the database pool.
 */
export async function query<T = Record<string, unknown>>(
  text: string,
  params?: unknown[],
  poolOverride?: Pool
): Promise<{ rows: T[]; rowCount: number | null }> {
  const pool = poolOverride || getDatabasePool();
  const res = await pool.query(text, params);
  return {
    rows: res.rows as T[],
    rowCount: res.rowCount,
  };
}

