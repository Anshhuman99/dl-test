/**
 * DI Test v0.5.1 — Temporal / Debounce Foundation
 * 
 * Provides reusable, configurable state tracking for continuous conditions that persist over time.
 * Supports the lifecycle:
 *   condition begins -> duration increases -> condition ends -> recovery
 * 
 * Crucially:
 * - A single bad frame is never treated as a serious incident.
 * - Thresholds are completely configurable and never hard-coded.
 * - Supports flap damping (grace periods) so momentary glitches don't fragment continuous conditions.
 */

import {
  ProctoringEventType,
  ProctoringSeverity,
  DEFAULT_EVENT_SEVERITY,
  compareSeverity,
} from './proctoring-types';
import {
  DEFAULT_TEMPORAL_THRESHOLDS,
  ProctoringThresholdOptions,
} from './proctoring-config';

export type ConditionPhase = 'INACTIVE' | 'DEBOUNCING' | 'ACTIVE' | 'RECOVERED';

export type ConditionTransition =
  | 'NONE'
  | 'CONDITION_BEGAN'
  | 'DURATION_INCREASED'
  | 'ESCALATED'
  | 'CONDITION_ENDED'
  | 'RECOVERED';

export interface ConditionObservation {
  attemptId: string;
  conditionType: ProctoringEventType;
  isConditionActive: boolean;
  observedAt: Date | number;
  confidence?: number | null;
  metadata?: Record<string, unknown>;
}

export interface ConditionState {
  attemptId: string;
  conditionType: ProctoringEventType;
  phase: ConditionPhase;
  startedAt: number;
  lastObservedAt: number;
  lastActiveAt: number;
  currentDurationMs: number;
  isIncidentEmitted: boolean;
  currentSeverity: ProctoringSeverity;
  confidence?: number | null;
  metadata: Record<string, unknown>;
}

export interface TemporalEvaluationResult {
  phase: ConditionPhase;
  transition: ConditionTransition;
  shouldEmitEvent: boolean;
  isSeriousIncident: boolean;
  durationMs: number;
  severity: ProctoringSeverity;
  eventToEmit?: {
    eventType: ProctoringEventType;
    severity: ProctoringSeverity;
    durationMs: number;
    occurredAt: Date;
    confidence?: number | null;
    metadata: Record<string, unknown>;
    isRecovery?: boolean;
  };
  updatedState: ConditionState;
}

/**
 * Pure function: Evaluates a state transition based on an observation and threshold configuration.
 */
export function evaluateTemporalTransition(
  currentState: ConditionState | null,
  observation: ConditionObservation,
  customConfig?: Partial<ProctoringThresholdOptions>
): TemporalEvaluationResult {
  const obsTime = typeof observation.observedAt === 'number'
    ? observation.observedAt
    : observation.observedAt.getTime();

  // Resolve config with fallback to condition defaults
  const typeConfig = DEFAULT_TEMPORAL_THRESHOLDS[observation.conditionType] || DEFAULT_TEMPORAL_THRESHOLDS.DEFAULT;
  const config: ProctoringThresholdOptions = {
    minDurationMs: customConfig?.minDurationMs ?? typeConfig.minDurationMs,
    gracePeriodMs: customConfig?.gracePeriodMs ?? typeConfig.gracePeriodMs,
    escalationTiers: customConfig?.escalationTiers ?? typeConfig.escalationTiers ?? [],
  };

  const baseSeverity = DEFAULT_EVENT_SEVERITY[observation.conditionType] || 'LOW';

  // CASE 1: Condition is active in current observation
  if (observation.isConditionActive) {
    if (!currentState || currentState.phase === 'INACTIVE' || currentState.phase === 'RECOVERED') {
      // 1.1 Condition begins
      const newState: ConditionState = {
        attemptId: observation.attemptId,
        conditionType: observation.conditionType,
        phase: 'DEBOUNCING',
        startedAt: obsTime,
        lastObservedAt: obsTime,
        lastActiveAt: obsTime,
        currentDurationMs: 0,
        isIncidentEmitted: false,
        currentSeverity: baseSeverity,
        confidence: observation.confidence,
        metadata: observation.metadata || {},
      };

      // If minDurationMs is 0, activate immediately; otherwise remain in debouncing
      if (config.minDurationMs === 0) {
        newState.phase = 'ACTIVE';
        newState.isIncidentEmitted = true;
        return {
          phase: 'ACTIVE',
          transition: 'CONDITION_BEGAN',
          shouldEmitEvent: true,
          isSeriousIncident: baseSeverity !== 'INFO',
          durationMs: 0,
          severity: baseSeverity,
          eventToEmit: {
            eventType: observation.conditionType,
            severity: baseSeverity,
            durationMs: 0,
            occurredAt: new Date(obsTime),
            confidence: observation.confidence,
            metadata: {
              ...observation.metadata,
              temporalPhase: 'ACTIVE',
              transition: 'CONDITION_BEGAN',
            },
          },
          updatedState: newState,
        };
      }

      // Single frame / within debounce window: do not treat as serious incident
      return {
        phase: 'DEBOUNCING',
        transition: 'CONDITION_BEGAN',
        shouldEmitEvent: false,
        isSeriousIncident: false,
        durationMs: 0,
        severity: baseSeverity,
        updatedState: newState,
      };
    }

    // 1.2 Condition continues / persists
    const durationMs = Math.max(0, obsTime - currentState.startedAt);
    const updatedMetadata = { ...currentState.metadata, ...(observation.metadata || {}) };

    let effectiveSeverity = currentState.currentSeverity;
    // Check escalation tiers
    if (config.escalationTiers) {
      for (const tier of config.escalationTiers) {
        if (durationMs >= tier.durationMs && compareSeverity(tier.severity, effectiveSeverity) > 0) {
          effectiveSeverity = tier.severity;
        }
      }
    }

    const escalated = compareSeverity(effectiveSeverity, currentState.currentSeverity) > 0;
    const crossedDebounce = !currentState.isIncidentEmitted && durationMs >= config.minDurationMs;

    const newState: ConditionState = {
      ...currentState,
      phase: 'ACTIVE',
      lastObservedAt: obsTime,
      lastActiveAt: obsTime,
      currentDurationMs: durationMs,
      currentSeverity: effectiveSeverity,
      confidence: observation.confidence ?? currentState.confidence,
      metadata: updatedMetadata,
      isIncidentEmitted: currentState.isIncidentEmitted || crossedDebounce,
    };

    if (crossedDebounce) {
      // Threshold crossed: emit first incident event
      return {
        phase: 'ACTIVE',
        transition: 'CONDITION_BEGAN',
        shouldEmitEvent: true,
        isSeriousIncident: effectiveSeverity !== 'INFO',
        durationMs,
        severity: effectiveSeverity,
        eventToEmit: {
          eventType: observation.conditionType,
          severity: effectiveSeverity,
          durationMs,
          occurredAt: new Date(obsTime),
          confidence: observation.confidence,
          metadata: {
            ...updatedMetadata,
            temporalPhase: 'ACTIVE',
            transition: 'THRESHOLD_CROSSED',
            initialDebounceMet: true,
          },
        },
        updatedState: newState,
      };
    }

    if (escalated) {
      // Escalated to higher severity tier
      return {
        phase: 'ACTIVE',
        transition: 'ESCALATED',
        shouldEmitEvent: true,
        isSeriousIncident: true,
        durationMs,
        severity: effectiveSeverity,
        eventToEmit: {
          eventType: observation.conditionType,
          severity: effectiveSeverity,
          durationMs,
          occurredAt: new Date(obsTime),
          confidence: observation.confidence,
          metadata: {
            ...updatedMetadata,
            temporalPhase: 'ACTIVE',
            transition: 'ESCALATED',
            previousSeverity: currentState.currentSeverity,
          },
        },
        updatedState: newState,
      };
    }

    // Condition still debouncing or persisting at same tier
    const isDebouncing = durationMs < config.minDurationMs;
    newState.phase = isDebouncing ? 'DEBOUNCING' : 'ACTIVE';

    return {
      phase: newState.phase,
      transition: 'DURATION_INCREASED',
      shouldEmitEvent: false,
      isSeriousIncident: false,
      durationMs,
      severity: effectiveSeverity,
      updatedState: newState,
    };
  }

  // CASE 2: Condition is inactive in current observation (Candidate is normal or condition absent)
  if (!currentState || currentState.phase === 'INACTIVE' || currentState.phase === 'RECOVERED') {
    // Already inactive/recovered, no transition
    return {
      phase: 'INACTIVE',
      transition: 'NONE',
      shouldEmitEvent: false,
      isSeriousIncident: false,
      durationMs: 0,
      severity: 'INFO',
      updatedState: currentState || {
        attemptId: observation.attemptId,
        conditionType: observation.conditionType,
        phase: 'INACTIVE',
        startedAt: obsTime,
        lastObservedAt: obsTime,
        lastActiveAt: obsTime,
        currentDurationMs: 0,
        isIncidentEmitted: false,
        currentSeverity: 'INFO',
        metadata: {},
      },
    };
  }

  // Flap damping: Check if inactive observation is within grace period
  const timeSinceLastActive = obsTime - currentState.lastActiveAt;
  if (timeSinceLastActive < config.gracePeriodMs) {
    // Within grace period — maintain active condition, do not terminate prematurely
    const newState: ConditionState = {
      ...currentState,
      lastObservedAt: obsTime,
    };
    return {
      phase: currentState.phase,
      transition: 'NONE',
      shouldEmitEvent: false,
      isSeriousIncident: false,
      durationMs: currentState.currentDurationMs,
      severity: currentState.currentSeverity,
      updatedState: newState,
    };
  }

  // Grace period expired: Condition ends -> recovery
  const totalDurationMs = Math.max(0, currentState.lastActiveAt - currentState.startedAt);
  const wasEmitted = currentState.isIncidentEmitted;

  const recoveredState: ConditionState = {
    ...currentState,
    phase: 'RECOVERED',
    lastObservedAt: obsTime,
    currentDurationMs: totalDurationMs,
  };

  if (wasEmitted) {
    // If an incident was previously emitted, emit RECOVERY event
    return {
      phase: 'RECOVERED',
      transition: 'RECOVERED',
      shouldEmitEvent: true,
      isSeriousIncident: false,
      durationMs: totalDurationMs,
      severity: 'INFO',
      eventToEmit: {
        eventType: observation.conditionType,
        severity: 'INFO',
        durationMs: totalDurationMs,
        occurredAt: new Date(obsTime),
        metadata: {
          ...currentState.metadata,
          temporalPhase: 'RECOVERED',
          transition: 'RECOVERY',
          isRecovery: true,
          totalDurationMs,
        },
        isRecovery: true,
      },
      updatedState: recoveredState,
    };
  }

  // If incident was never emitted (e.g. transient glitch ended before minDurationMs), clear quietly
  return {
    phase: 'INACTIVE',
    transition: 'CONDITION_ENDED',
    shouldEmitEvent: false,
    isSeriousIncident: false,
    durationMs: totalDurationMs,
    severity: 'INFO',
    updatedState: {
      ...recoveredState,
      phase: 'INACTIVE',
    },
  };
}

/**
 * Stateful in-memory tracker managing continuous conditions across attempts.
 */
export class TemporalConditionTracker {
  private states = new Map<string, ConditionState>();

  private makeKey(attemptId: string, conditionType: ProctoringEventType): string {
    return `${attemptId}::${conditionType}`;
  }

  /**
   * Records a new observation for an attempt and condition.
   */
  public recordObservation(
    attemptId: string,
    conditionType: ProctoringEventType,
    isConditionActive: boolean,
    observedAt: Date | number = new Date(),
    metadata?: Record<string, unknown>,
    confidence?: number | null,
    customConfig?: Partial<ProctoringThresholdOptions>
  ): TemporalEvaluationResult {
    const key = this.makeKey(attemptId, conditionType);
    const currentState = this.states.get(key) || null;

    const observation: ConditionObservation = {
      attemptId,
      conditionType,
      isConditionActive,
      observedAt,
      metadata,
      confidence,
    };

    const result = evaluateTemporalTransition(currentState, observation, customConfig);
    this.states.set(key, result.updatedState);
    return result;
  }

  /**
   * Retrieves current condition state if tracked.
   */
  public getConditionState(attemptId: string, conditionType: ProctoringEventType): ConditionState | null {
    return this.states.get(this.makeKey(attemptId, conditionType)) || null;
  }

  /**
   * Returns all active conditions for an attempt.
   */
  public getActiveConditions(attemptId: string): ConditionState[] {
    const active: ConditionState[] = [];
    for (const [key, state] of this.states.entries()) {
      if (key.startsWith(`${attemptId}::`) && (state.phase === 'ACTIVE' || state.phase === 'DEBOUNCING')) {
        active.push(state);
      }
    }
    return active;
  }

  /**
   * Manually resolves a condition for an attempt.
   */
  public resolveCondition(
    attemptId: string,
    conditionType: ProctoringEventType,
    resolvedAt: Date | number = new Date()
  ): TemporalEvaluationResult | null {
    const key = this.makeKey(attemptId, conditionType);
    const currentState = this.states.get(key);
    if (!currentState || currentState.phase === 'INACTIVE' || currentState.phase === 'RECOVERED') {
      return null;
    }

    const result = this.recordObservation(attemptId, conditionType, false, resolvedAt);
    return result;
  }

  /**
   * Cleans up tracking for an attempt.
   */
  public resetAttempt(attemptId: string): void {
    for (const key of Array.from(this.states.keys())) {
      if (key.startsWith(`${attemptId}::`)) {
        this.states.delete(key);
      }
    }
  }

  /**
   * Clears all tracked states.
   */
  public resetAll(): void {
    this.states.clear();
  }
}

// Global default singleton instance
export const globalTemporalTracker = new TemporalConditionTracker();
