import { publishProctoringEvents, redisProctoringEnabled } from './proctoring-pubsub';
/**
 * DI Test v0.5.1 — Central Proctoring Event Service
 * 
 * Responsible for validating, normalizing, debouncing, and persisting all ProctoringEvents.
 * Enforces strict multi-tenant isolation, attempt ownership, role security,
 * server-authoritative time ordering, and feature flag controls.
 */

import { Pool } from 'pg';
import { getDatabasePool } from './db';
import { ServiceError } from './cbt-service';
import {
  ALL_PROCTORING_EVENT_TYPES,
  DEFAULT_EVENT_SEVERITY,
  isProctoringEventType,
  isProctoringSeverity,
  isTrustedEventType,
  CreateProctoringEventInput,
  EventCallerContext,
  ProctoringEventRecord,
  ProctoringEventType,
  ProctoringSeverity,
} from './proctoring-types';
import { isProctoringFeatureEnabled } from './proctoring-config';

export interface ProctoringEventResult {
  success: boolean;
  enabled: boolean;
  event: ProctoringEventRecord | null;
  isDuplicate?: boolean;
}

/**
 * Validates the event input payload and security context.
 */
export function validateProctoringEventInput(
  input: CreateProctoringEventInput,
  caller: EventCallerContext
): {
  normalizedEventType: ProctoringEventType;
  normalizedSeverity: ProctoringSeverity;
  normalizedConfidence: number | null;
  normalizedDurationMs: number;
  occurredAt: Date;
  metadata: Record<string, unknown>;
} {
  const { eventType, severity, confidence, durationMs, metadata, occurredAt, clientObservedAt } = input;

  // 1. Validate event type presence and type
  if (!eventType || typeof eventType !== 'string' || eventType.trim().length === 0) {
    throw new ServiceError('Event type is required and must be a valid non-empty string.', 400);
  }

  const cleanEventType = eventType.trim().toUpperCase();

  // 2. Prevent forbidden/accusatory event names ("CHEATING", etc.)
  if (cleanEventType.includes('CHEAT')) {
    throw new ServiceError(
      'Invalid event type: Observation events cannot use accusatory terms like CHEATING. Invigilator makes final judgment.',
      400
    );
  }

  // 3. Extensible event type validation
  if (!isProctoringEventType(cleanEventType)) {
    throw new ServiceError(
      `Invalid event type '${eventType}'. Must be one of: ${ALL_PROCTORING_EVENT_TYPES.join(', ')}`,
      400
    );
  }

  // 4. Security rule: Candidates cannot create trusted events
  if (caller.role === 'STUDENT' && isTrustedEventType(cleanEventType)) {
    throw new ServiceError(
      `Candidates are not authorized to submit trusted identity verification events (${cleanEventType}).`,
      403
    );
  }

  // 5. Confidence validation (support optional confidence values, never invent them)
  let normalizedConfidence: number | null = null;
  if (confidence !== undefined && confidence !== null) {
    if (typeof confidence !== 'number' || isNaN(confidence) || !isFinite(confidence)) {
      throw new ServiceError('Invalid confidence score. Must be a finite number between 0 and 100.', 400);
    }
    if (confidence < 0 || confidence > 100) {
      throw new ServiceError('Invalid confidence score. Must be between 0 and 100.', 400);
    }
    normalizedConfidence = Math.round(confidence * 100) / 100;
  }

  // 6. Severity validation (defaults to standard observational severity if omitted)
  let normalizedSeverity: ProctoringSeverity;
  if (severity !== undefined && severity !== null) {
    if (!isProctoringSeverity(severity)) {
      throw new ServiceError(
        `Invalid severity '${severity}'. Must be one of: INFO, LOW, MEDIUM, HIGH, CRITICAL.`,
        400
      );
    }
    normalizedSeverity = severity;
  } else {
    normalizedSeverity = DEFAULT_EVENT_SEVERITY[cleanEventType] || 'LOW';
  }

  // 7. Duration validation
  let normalizedDurationMs = 0;
  if (durationMs !== undefined && durationMs !== null) {
    if (typeof durationMs !== 'number' || isNaN(durationMs) || !isFinite(durationMs) || durationMs < 0) {
      throw new ServiceError('Invalid duration_ms. Must be a non-negative integer.', 400);
    }
    normalizedDurationMs = Math.floor(durationMs);
  }

  // 8. Metadata validation
  let normalizedMetadata: Record<string, unknown> = {};
  if (metadata !== undefined && metadata !== null) {
    if (typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new ServiceError('Invalid metadata. Must be a key-value object.', 400);
    }
    normalizedMetadata = { ...metadata };
    if (!caller.isTrustedService && caller.role === 'STUDENT') {
      // Keep candidate-supplied telemetry scalar and scoped to established labels.
      const labels = new Set(['frameWidth', 'frameHeight', 'angle', 'warning', 'source', 'testTag', 'client_event_id']);
      normalizedMetadata = Object.fromEntries(Object.entries(normalizedMetadata).filter(([key, value]) =>
        labels.has(key) && (typeof value === 'number' && Number.isFinite(value) ||
          typeof value === 'string' && /^[a-zA-Z0-9_. -]{1,80}$/.test(value)),
      ));
    } else if (!caller.isTrustedService) {
      delete normalizedMetadata.observationSource;
      delete normalizedMetadata.evidenceChangedAt;
    }
  }

  // 9. Timestamps normalization
  // Support client_observed_at / occurredAt, but sanitize and validate
  let parsedOccurredAt: Date;
  const rawTime = clientObservedAt || occurredAt;
  if (rawTime) {
    const d = new Date(rawTime);
    if (!isNaN(d.getTime())) {
      parsedOccurredAt = d;
    } else {
      parsedOccurredAt = new Date();
    }
  } else {
    parsedOccurredAt = new Date();
  }

  return {
    normalizedEventType: cleanEventType,
    normalizedSeverity,
    normalizedConfidence,
    normalizedDurationMs,
    occurredAt: parsedOccurredAt,
    metadata: normalizedMetadata,
  };
}

/**
 * Maps a raw PostgreSQL row to a ProctoringEventRecord.
 */
function mapRowToRecord(row: Record<string, unknown>): ProctoringEventRecord {
  return {
    id: row.id as string,
    institutionId: row.institution_id as string,
    attemptId: row.attempt_id as string,
    eventType: row.event_type as ProctoringEventType,
    occurredAt: new Date(row.occurred_at as string).toISOString(),
    serverReceivedAt: new Date(row.server_received_at as string).toISOString(),
    serverCreatedAt: new Date(row.server_created_at as string).toISOString(),
    durationMs: Number(row.duration_ms || 0),
    confidence: row.confidence !== null && row.confidence !== undefined ? Number(row.confidence) : null,
    severity: row.severity as ProctoringSeverity,
    evidenceId: (row.evidence_id as string) || null,
    metadata: (row.metadata as Record<string, unknown>) || {},
    createdAt: new Date(row.created_at as string).toISOString(),
  };
}

/**
 * Creates and persists a ProctoringEvent in the database.
 */
export async function createProctoringEvent(
  input: CreateProctoringEventInput,
  caller: EventCallerContext,
  poolOverride?: Pool,
  acceptedObservationAt?: Date,
): Promise<ProctoringEventResult> {
  // 1. Feature flag check: If proctoring is disabled, safely bypass persistence
  if (!isProctoringFeatureEnabled()) {
    return {
      success: true,
      enabled: false,
      event: null,
    };
  }

  // Server-authoritative receive timestamp
  const serverReceivedAt = new Date();
  const pool = poolOverride || getDatabasePool();

  if (!input.attemptId || typeof input.attemptId !== 'string') {
    throw new ServiceError('Attempt ID is required.', 400);
  }

  // 2. Validate attempt ownership and tenant isolation
  const attemptRes = await pool.query(
    `SELECT id, institution_id, student_id, exam_id, status, expires_at, submitted_at, expires_at > NOW() AS unexpired
     FROM exam_attempts
     WHERE id = $1`,
    [input.attemptId]
  );

  if (attemptRes.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const attempt = attemptRes.rows[0];

  // Tenant isolation: Attempt must belong to caller's institution
  if (attempt.institution_id !== caller.institutionId) {
    throw new ServiceError('Attempt not found.', 404);
  }

  // Attempt ownership: Candidate can only submit for their own attempt
  if (caller.role === 'STUDENT') {
    if (caller.userId && attempt.student_id !== caller.userId) {
      throw new ServiceError('Attempt not found.', 404);
    }

    // Active attempt validation: Events can only be logged for in-progress attempts
    const acceptedWhileActive = caller.isTrustedService && acceptedObservationAt &&
      acceptedObservationAt <= attempt.expires_at && (!attempt.submitted_at || acceptedObservationAt <= attempt.submitted_at);
    if (!acceptedWhileActive && (attempt.status !== 'IN_PROGRESS' || (caller.isTrustedService && !attempt.unexpired))) {
      throw new ServiceError('Proctoring events can only be logged for active attempts.', 400);
    }
  }

  // 3. Validate input payload and permissions
  const validated = validateProctoringEventInput(input, caller);

  // 4. Duplicate handling & idempotency
  const idempotencyKey = input.idempotencyKey || (validated.metadata.client_event_id as string) || null;
  if (idempotencyKey !== null &&
      (typeof idempotencyKey !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(idempotencyKey))) {
    throw new ServiceError('Invalid event idempotency key.', 400);
  }

  if (idempotencyKey) {
    const existingByIdempotency = await pool.query(
      `SELECT * FROM proctoring_events
       WHERE attempt_id = $1 AND metadata->>'client_event_id' = $2
       LIMIT 1`,
      [input.attemptId, idempotencyKey]
    );

    if (existingByIdempotency.rows.length > 0) {
      return {
        success: true,
        enabled: true,
        event: mapRowToRecord(existingByIdempotency.rows[0]),
        isDuplicate: true,
      };
    }
    validated.metadata.client_event_id = idempotencyKey;
  } else {
    // Content-based duplicate detection within 2000ms window
    const recentDuplicate = await pool.query(
      `SELECT * FROM proctoring_events
       WHERE attempt_id = $1 
         AND event_type = $2 
         AND occurred_at = $3
         AND duration_ms = $4
         AND server_created_at >= NOW() - INTERVAL '5 seconds'
       LIMIT 1`,
      [input.attemptId, validated.normalizedEventType, validated.occurredAt.toISOString(), validated.normalizedDurationMs]
    );

    if (recentDuplicate.rows.length > 0) {
      return {
        success: true,
        enabled: true,
        event: mapRowToRecord(recentDuplicate.rows[0]),
        isDuplicate: true,
      };
    }
  }

  // 5. Server-authoritative creation timestamp
  const serverCreatedAt = new Date();

  // 6. Persist into proctoring_events
  const insertRes = await pool.query(
    `WITH saved AS (INSERT INTO proctoring_events (
       institution_id,
       attempt_id,
       event_type,
       occurred_at,
       server_received_at,
       server_created_at,
       duration_ms,
       confidence,
       severity,
       evidence_id,
       metadata,
       created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *), notification AS (
     SELECT saved.*, json_build_object(
       'examId', $13::uuid, 'institutionId', saved.institution_id,
       'id', saved.id, 'attemptId', saved.attempt_id, 'eventType', saved.event_type,
       'severity', saved.severity, 'durationMs', saved.duration_ms,
       'serverCreatedAt', saved.server_created_at,
       'recovered', COALESCE(saved.metadata->'isRecovery' = 'true'::jsonb, false),
       'evidenceId', saved.evidence_id
     )::text AS notification
     FROM saved)
     SELECT notification.*, CASE WHEN NOT $14::boolean
       THEN pg_notify('di_proctoring_event', notification.notification) END
     FROM notification`,
    [
      attempt.institution_id,
      input.attemptId,
      validated.normalizedEventType,
      validated.occurredAt.toISOString(),
      serverReceivedAt.toISOString(),
      serverCreatedAt.toISOString(),
      validated.normalizedDurationMs,
      validated.normalizedConfidence,
      validated.normalizedSeverity,
      input.evidenceId || null,
      JSON.stringify(validated.metadata),
      serverCreatedAt.toISOString(),
      attempt.exam_id,
      redisProctoringEnabled(),
    ]
  );

  await publishProctoringEvents(insertRes.rows);
  const record = mapRowToRecord(insertRes.rows[0]);

  return {
    success: true,
    enabled: true,
    event: record,
    isDuplicate: false,
  };
}

/**
 * Retrieves chronological proctoring events for an attempt, authoritative by server_created_at ASC.
 */
export async function getAttemptProctoringEvents(
  attemptId: string,
  institutionId: string,
  options: {
    eventType?: string;
    minSeverity?: ProctoringSeverity;
    limit?: number;
    offset?: number;
  } = {},
  poolOverride?: Pool
): Promise<ProctoringEventRecord[]> {
  const pool = poolOverride || getDatabasePool();

  // Verify attempt and tenant existence
  const attemptRes = await pool.query(
    `SELECT id, institution_id FROM exam_attempts WHERE id = $1`,
    [attemptId]
  );

  if (attemptRes.rows.length === 0 || attemptRes.rows[0].institution_id !== institutionId) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const queryParams: unknown[] = [attemptId, institutionId];
  let whereClause = `WHERE attempt_id = $1 AND institution_id = $2`;

  if (options.eventType) {
    queryParams.push(options.eventType);
    whereClause += ` AND event_type = $${queryParams.length}`;
  }

  // Order strictly by server_created_at ASC, id ASC (Server-authoritative time ordering!)
  let query = `
    SELECT *
    FROM proctoring_events
    ${whereClause}
    ORDER BY server_created_at ASC, id ASC
  `;

  if (options.limit && options.limit > 0) {
    queryParams.push(options.limit);
    query += ` LIMIT $${queryParams.length}`;
  }

  if (options.offset && options.offset > 0) {
    queryParams.push(options.offset);
    query += ` OFFSET $${queryParams.length}`;
  }

  const res = await pool.query(query, queryParams);
  return res.rows.map(mapRowToRecord);
}
