/**
 * DI Test — Environment Variable Manager & Validator (v0.4.0)
 * Validates and exposes typed configuration across development, staging, and production.
 */

export interface AppConfig {
  nodeEnv: 'development' | 'staging' | 'production' | 'test';
  port: number;
  databaseUrl?: string;
  dbHost: string;
  dbPort: number;
  dbName: string;
  dbUser: string;
  dbPassword?: string;
  dbSsl: boolean;
  dbPoolMax: number;
  dbPoolMin: number;
  dbIdleTimeoutMs: number;
  dbConnectionTimeoutMs: number;
  faceServiceUrl: string;
  sessionExpiryHours: number;
  proctoringEnabled: boolean;
}

export function validateEnvironment(): AppConfig {
  const nodeEnv = (process.env.NODE_ENV || 'development') as AppConfig['nodeEnv'];
  const isProd = nodeEnv === 'production';

  // Required in production
  if (isProd) {
    if (!process.env.DATABASE_URL && !process.env.DB_PASSWORD) {
      console.warn('[ENV WARNING] Production deployment missing DB_PASSWORD or DATABASE_URL.');
    }
  }

  const port = parseInt(process.env.PORT || '3000', 10);
  const dbPort = parseInt(process.env.DB_PORT || '5432', 10);
  const dbPoolMax = parseInt(process.env.DB_POOL_MAX || (isProd ? '20' : '10'), 10);
  const dbPoolMin = parseInt(process.env.DB_POOL_MIN || '2', 10);
  const dbIdleTimeoutMs = parseInt(process.env.DB_IDLE_TIMEOUT_MS || '30000', 10);
  const dbConnectionTimeoutMs = parseInt(process.env.DB_CONNECTION_TIMEOUT_MS || '5000', 10);

  return {
    nodeEnv,
    port,
    databaseUrl: process.env.DATABASE_URL,
    dbHost: process.env.DB_HOST || 'localhost',
    dbPort,
    dbName: process.env.DB_NAME || 'di_test',
    dbUser: process.env.DB_USER || 'postgres',
    dbPassword: process.env.DB_PASSWORD,
    dbSsl: process.env.DB_SSL === 'true',
    dbPoolMax,
    dbPoolMin,
    dbIdleTimeoutMs,
    dbConnectionTimeoutMs,
    faceServiceUrl: process.env.FACE_SERVICE_URL || 'http://localhost:8000',
    sessionExpiryHours: parseInt(process.env.SESSION_EXPIRY_HOURS || '8', 10),
    proctoringEnabled: process.env.ENABLE_PROCTORING !== 'false' && process.env.PROCTORING_ENABLED !== 'false',
  };
}
