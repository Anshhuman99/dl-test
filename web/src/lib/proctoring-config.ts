/**
 * DI Test v0.5.1 — Proctoring Configuration & Feature Flags
 * 
 * Manages the proctoring feature flag and configurable operational thresholds.
 * When proctoring is disabled, standard examination execution (answers, submission,
 * timer, evaluation) continues seamlessly without failure.
 */

let runtimeFeatureFlagOverride: boolean | null = null;

/**
 * Checks whether real-time proctoring is enabled.
 * Evaluates runtime programmatic override first, then environment variables.
 */
export function isProctoringFeatureEnabled(): boolean {
  if (runtimeFeatureFlagOverride !== null) {
    return runtimeFeatureFlagOverride;
  }

  const envEnable = process.env.ENABLE_PROCTORING;
  const envProctoring = process.env.PROCTORING_ENABLED;

  if (envEnable !== undefined && (envEnable === 'false' || envEnable === '0' || envEnable === 'disabled')) {
    return false;
  }

  if (envProctoring !== undefined && (envProctoring === 'false' || envProctoring === '0' || envProctoring === 'disabled')) {
    return false;
  }

  return true;
}

/**
 * Programmatically overrides the proctoring feature flag (primarily for tests and dynamic configuration).
 * Passing null resets to the environment variable.
 */
export function setProctoringFeatureEnabled(enabled: boolean | null): void {
  runtimeFeatureFlagOverride = enabled;
}

/**
 * Configurable thresholds for temporal debounce and incident escalation.
 * Keep thresholds configurable — do not hardcode behaviour-specific values.
 */
export interface ProctoringThresholdOptions {
  /** Debounce duration in milliseconds before condition is considered an incident (e.g. 2000ms) */
  minDurationMs: number;
  /** Flap damping grace period in milliseconds (e.g. 800ms) */
  gracePeriodMs: number;
  /** Escalation tiers for sustained conditions */
  escalationTiers?: Array<{
    durationMs: number;
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  }>;
}

export const DEFAULT_TEMPORAL_THRESHOLDS: Record<string, ProctoringThresholdOptions> = {
  // Presence conditions
  FACE_ABSENT: {
    minDurationMs: 3000, // 3 seconds absent before incident
    gracePeriodMs: 1000,
    escalationTiers: [
      { durationMs: 10000, severity: 'MEDIUM' },
      { durationMs: 30000, severity: 'HIGH' },
    ],
  },
  MULTIPLE_FACES: {
    minDurationMs: 1500,
    gracePeriodMs: 1000,
    escalationTiers: [
      { durationMs: 5000, severity: 'HIGH' },
    ],
  },
  CAMERA_LOST: {
    minDurationMs: 2000,
    gracePeriodMs: 1000,
    escalationTiers: [
      { durationMs: 10000, severity: 'CRITICAL' },
    ],
  },

  // Behavioural observations (observations, not accusations)
  LOOKING_AWAY: {
    minDurationMs: 4000, // Sustained looking away (e.g. > 4s)
    gracePeriodMs: 1500,
    escalationTiers: [
      { durationMs: 15000, severity: 'MEDIUM' },
    ],
  },
  HEAD_TILT: {
    minDurationMs: 5000,
    gracePeriodMs: 1500,
    escalationTiers: [
      { durationMs: 20000, severity: 'MEDIUM' },
    ],
  },
  POSSIBLE_SPEECH: {
    minDurationMs: 2000,
    gracePeriodMs: 1000,
    escalationTiers: [
      { durationMs: 8000, severity: 'MEDIUM' },
    ],
  },

  // Fallback default for any condition
  DEFAULT: {
    minDurationMs: 2000,
    gracePeriodMs: 1000,
    escalationTiers: [],
  },
};
