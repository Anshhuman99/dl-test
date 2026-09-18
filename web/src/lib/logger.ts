/**
 * DI Test — Production Structured Logger (v0.4.0)
 * Emits machine-readable JSON logs with correlation IDs and automated secret masking.
 */

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface LogContext {
  requestId?: string;
  institutionId?: string;
  userId?: string;
  attemptId?: string;
  examId?: string;
  action?: string;
  [key: string]: unknown;
}

const SENSITIVE_KEY_PATTERNS = [
  /password/i,
  /secret/i,
  /token/i,
  /hash/i,
  /authorization/i,
  /cookie/i,
  /snapshot_data/i,
  /reference_image/i,
  /candidate_image/i,
];

/**
 * Recursively masks sensitive fields in log payloads to prevent credential/biometric leakage.
 */
export function maskSensitiveData(data: unknown): unknown {
  if (!data || typeof data !== 'object') {
    return data;
  }

  if (Array.isArray(data)) {
    return data.map((item) => maskSensitiveData(item));
  }

  const masked: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    const isSensitive = SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(key));
    if (isSensitive) {
      masked[key] = '[REDACTED]';
    } else if (value && typeof value === 'object') {
      masked[key] = maskSensitiveData(value);
    } else {
      masked[key] = value;
    }
  }

  return masked;
}

export class Logger {
  private formatLog(level: LogLevel, message: string, context?: LogContext, error?: unknown): string {
    const entry: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level,
      message,
      environment: process.env.NODE_ENV || 'development',
    };

    if (context) {
      entry.context = maskSensitiveData(context);
    }

    if (error) {
      if (error instanceof Error) {
        entry.error = {
          name: error.name,
          message: error.message,
          stack: process.env.NODE_ENV === 'production' ? undefined : error.stack,
        };
      } else {
        entry.error = String(error);
      }
    }

    return JSON.stringify(entry);
  }

  public debug(message: string, context?: LogContext): void {
    if (process.env.NODE_ENV !== 'production' || process.env.DEBUG === 'true') {
      console.debug(this.formatLog('DEBUG', message, context));
    }
  }

  public info(message: string, context?: LogContext): void {
    console.log(this.formatLog('INFO', message, context));
  }

  public warn(message: string, context?: LogContext, error?: unknown): void {
    console.warn(this.formatLog('WARN', message, context, error));
  }

  public error(message: string, context?: LogContext, error?: unknown): void {
    console.error(this.formatLog('ERROR', message, context, error));
  }
}

export const logger = new Logger();
