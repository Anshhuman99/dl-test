/**
 * DI Test v0.5.1 — Proctoring Event Foundation Types & Enums
 * 
 * Centralised domain types for real-time exam proctoring signals, observations,
 * and temporal condition tracking.
 */

export const PROCTORING_SEVERITIES = ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type ProctoringSeverity = (typeof PROCTORING_SEVERITIES)[number];

export const PROCTORING_EVENT_CATEGORIES = ['IDENTITY', 'PRESENCE', 'BEHAVIOUR', 'SYSTEM'] as const;
export type ProctoringEventCategory = (typeof PROCTORING_EVENT_CATEGORIES)[number];

// 1. Identity signals
export const IDENTITY_EVENT_TYPES = [
  'FACE_VERIFIED',
  'FACE_UNCERTAIN',
  'FACE_MISMATCH',
  'LIVENESS_FAILED',
  'LIVENESS_UNCERTAIN',
] as const;

// 2. Presence observations
export const PRESENCE_EVENT_TYPES = [
  'FACE_PRESENT',
  'FACE_ABSENT',
  'MULTIPLE_FACES',
  'CAMERA_LOST',
] as const;

// 3. Behavioural signals (Observations only, never accusations of cheating)
export const BEHAVIOUR_EVENT_TYPES = [
  'LOOKING_AWAY',
  'HEAD_TILT',
  'POSSIBLE_SPEECH',
] as const;

// 4. System telemetry & infrastructure signals
export const SYSTEM_EVENT_TYPES = [
  'SYSTEM_WARNING',
] as const;

export const ALL_PROCTORING_EVENT_TYPES = [
  ...IDENTITY_EVENT_TYPES,
  ...PRESENCE_EVENT_TYPES,
  ...BEHAVIOUR_EVENT_TYPES,
  ...SYSTEM_EVENT_TYPES,
] as const;

export type ProctoringEventType = (typeof ALL_PROCTORING_EVENT_TYPES)[number];

/**
 * Trusted event types that can ONLY be emitted by server-authoritative
 * biometrics/services, never by untrusted candidate browser clients.
 */
export const TRUSTED_EVENT_TYPES = new Set<ProctoringEventType>([
  'FACE_VERIFIED',
  'FACE_UNCERTAIN',
  'FACE_MISMATCH',
  'LIVENESS_FAILED',
  'LIVENESS_UNCERTAIN',
]);

/**
 * Default observational severity mapping.
 * Behavioural signals are observations and start at LOW/INFO.
 */
export const DEFAULT_EVENT_SEVERITY: Record<ProctoringEventType, ProctoringSeverity> = {
  // Identity
  FACE_VERIFIED: 'INFO',
  FACE_UNCERTAIN: 'LOW',
  FACE_MISMATCH: 'MEDIUM',
  LIVENESS_FAILED: 'MEDIUM',
  LIVENESS_UNCERTAIN: 'LOW',

  // Presence
  FACE_PRESENT: 'INFO',
  FACE_ABSENT: 'LOW',
  MULTIPLE_FACES: 'MEDIUM',
  CAMERA_LOST: 'HIGH',

  // Behaviour (Observations, not misconduct decisions)
  LOOKING_AWAY: 'LOW',
  HEAD_TILT: 'LOW',
  POSSIBLE_SPEECH: 'LOW',

  // System
  SYSTEM_WARNING: 'LOW',
};

/**
 * Category resolver for an event type.
 */
export function getProctoringEventCategory(eventType: ProctoringEventType): ProctoringEventCategory {
  if ((IDENTITY_EVENT_TYPES as readonly string[]).includes(eventType)) return 'IDENTITY';
  if ((PRESENCE_EVENT_TYPES as readonly string[]).includes(eventType)) return 'PRESENCE';
  if ((BEHAVIOUR_EVENT_TYPES as readonly string[]).includes(eventType)) return 'BEHAVIOUR';
  return 'SYSTEM';
}

/**
 * Type guard for ProctoringSeverity.
 */
export function isProctoringSeverity(value: unknown): value is ProctoringSeverity {
  return typeof value === 'string' && (PROCTORING_SEVERITIES as readonly string[]).includes(value);
}

/**
 * Type guard for ProctoringEventType.
 */
export function isProctoringEventType(value: unknown): value is ProctoringEventType {
  return typeof value === 'string' && (ALL_PROCTORING_EVENT_TYPES as readonly string[]).includes(value);
}

/**
 * Checks whether an event type is trusted (server-only).
 */
export function isTrustedEventType(eventType: ProctoringEventType): boolean {
  return TRUSTED_EVENT_TYPES.has(eventType);
}

/**
 * Numeric weight for comparing severities.
 */
export function getSeverityRank(severity: ProctoringSeverity): number {
  switch (severity) {
    case 'INFO':
      return 0;
    case 'LOW':
      return 1;
    case 'MEDIUM':
      return 2;
    case 'HIGH':
      return 3;
    case 'CRITICAL':
      return 4;
  }
}

/**
 * Compares two severities. Returns positive if a > b, negative if a < b, 0 if equal.
 */
export function compareSeverity(a: ProctoringSeverity, b: ProctoringSeverity): number {
  return getSeverityRank(a) - getSeverityRank(b);
}

/**
 * Database record for a persistent ProctoringEvent.
 */
export interface ProctoringEventRecord {
  id: string;
  institutionId: string;
  attemptId: string;
  eventType: ProctoringEventType;
  occurredAt: string;
  serverReceivedAt: string;
  serverCreatedAt: string;
  durationMs: number;
  confidence: number | null;
  severity: ProctoringSeverity;
  evidenceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

/**
 * Input for creating a ProctoringEvent.
 */
export interface CreateProctoringEventInput {
  attemptId: string;
  institutionId?: string;
  eventType: ProctoringEventType | string;
  occurredAt?: string | Date | number | null;
  clientObservedAt?: string | Date | number | null;
  durationMs?: number;
  confidence?: number | null;
  severity?: ProctoringSeverity;
  evidenceId?: string | null;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string | null;
}

/**
 * Security context of the caller attempting to create a proctoring event.
 */
export interface EventCallerContext {
  role: 'STUDENT' | 'TEACHER' | 'ADMIN' | 'SYSTEM';
  userId?: string;
  institutionId: string;
  isTrustedService?: boolean;
}
