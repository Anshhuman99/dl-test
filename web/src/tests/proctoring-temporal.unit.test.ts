import { describe, it, expect, beforeEach } from 'vitest';
import {
  evaluateTemporalTransition,
  TemporalConditionTracker,
  ConditionState,
} from '@/lib/proctoring-temporal';

describe('v0.5.1 Temporal / Debounce Foundation Unit Tests', () => {
  let tracker: TemporalConditionTracker;
  const attemptId = 'a1111111-1111-1111-1111-111111111111';

  beforeEach(() => {
    tracker = new TemporalConditionTracker();
  });

  describe('1. Debounce and Glitch Rejection (Single Bad Frame)', () => {
    it('does NOT treat a single bad frame as a serious incident', () => {
      const t0 = 100000;
      const res = evaluateTemporalTransition(
        null,
        {
          attemptId,
          conditionType: 'LOOKING_AWAY',
          isConditionActive: true,
          observedAt: t0,
        },
        { minDurationMs: 3000 }
      );

      expect(res.phase).toBe('DEBOUNCING');
      expect(res.transition).toBe('CONDITION_BEGAN');
      expect(res.shouldEmitEvent).toBe(false);
      expect(res.isSeriousIncident).toBe(false);
      expect(res.durationMs).toBe(0);
    });

    it('clears transient glitch silently if condition clears before debounce threshold', () => {
      const t0 = 100000;
      // Frame 1: condition begins
      const res1 = evaluateTemporalTransition(
        null,
        {
          attemptId,
          conditionType: 'FACE_ABSENT',
          isConditionActive: true,
          observedAt: t0,
        },
        { minDurationMs: 2000, gracePeriodMs: 500 }
      );
      expect(res1.phase).toBe('DEBOUNCING');
      expect(res1.shouldEmitEvent).toBe(false);

      // Frame 2 (after 600ms): candidate face returns (condition inactive, beyond gracePeriod)
      const res2 = evaluateTemporalTransition(
        res1.updatedState,
        {
          attemptId,
          conditionType: 'FACE_ABSENT',
          isConditionActive: false,
          observedAt: t0 + 700,
        },
        { minDurationMs: 2000, gracePeriodMs: 500 }
      );

      // Glitch cleared without creating an incident or emitting an event
      expect(res2.phase).toBe('INACTIVE');
      expect(res2.transition).toBe('CONDITION_ENDED');
      expect(res2.shouldEmitEvent).toBe(false);
      expect(res2.isSeriousIncident).toBe(false);
    });
  });

  describe('2. Condition Lifecycle: Begins -> Increases -> Escalates -> Recovery', () => {
    it('executes full condition lifecycle with escalation and recovery', () => {
      const t0 = 100000;
      const config = {
        minDurationMs: 2000,
        gracePeriodMs: 1000,
        escalationTiers: [
          { durationMs: 5000, severity: 'MEDIUM' as const },
          { durationMs: 10000, severity: 'HIGH' as const },
        ],
      };

      // Step 1: Condition begins at t0 (0ms)
      const r1 = tracker.recordObservation(attemptId, 'LOOKING_AWAY', true, t0, {}, null, config);
      expect(r1.phase).toBe('DEBOUNCING');
      expect(r1.shouldEmitEvent).toBe(false);

      // Step 2: Observation at t0 + 1000ms (still debouncing, 1s < 2s)
      const r2 = tracker.recordObservation(attemptId, 'LOOKING_AWAY', true, t0 + 1000, {}, null, config);
      expect(r2.phase).toBe('DEBOUNCING');
      expect(r2.shouldEmitEvent).toBe(false);
      expect(r2.durationMs).toBe(1000);

      // Step 3: Observation at t0 + 2000ms (crosses 2000ms threshold -> emits incident!)
      const r3 = tracker.recordObservation(attemptId, 'LOOKING_AWAY', true, t0 + 2000, {}, null, config);
      expect(r3.phase).toBe('ACTIVE');
      expect(r3.shouldEmitEvent).toBe(true);
      expect(r3.severity).toBe('LOW');
      expect(r3.durationMs).toBe(2000);
      expect(r3.eventToEmit?.metadata.transition).toBe('THRESHOLD_CROSSED');

      // Step 4: Observation at t0 + 3500ms (persisting at LOW, 3.5s < 5s)
      const r4 = tracker.recordObservation(attemptId, 'LOOKING_AWAY', true, t0 + 3500, {}, null, config);
      expect(r4.phase).toBe('ACTIVE');
      expect(r4.shouldEmitEvent).toBe(false); // No new event emitted while unchanged tier
      expect(r4.durationMs).toBe(3500);

      // Step 5: Observation at t0 + 5200ms (crosses 5000ms escalation tier -> escalates to MEDIUM)
      const r5 = tracker.recordObservation(attemptId, 'LOOKING_AWAY', true, t0 + 5200, {}, null, config);
      expect(r5.phase).toBe('ACTIVE');
      expect(r5.transition).toBe('ESCALATED');
      expect(r5.shouldEmitEvent).toBe(true);
      expect(r5.severity).toBe('MEDIUM');
      expect(r5.durationMs).toBe(5200);

      // Step 6: Flapping damping at t0 + 5500ms (temporary false detection within 1000ms grace period)
      const r6 = tracker.recordObservation(attemptId, 'LOOKING_AWAY', false, t0 + 5500, {}, null, config);
      expect(r6.phase).toBe('ACTIVE'); // Remains active due to grace period!
      expect(r6.shouldEmitEvent).toBe(false);

      // Step 7: Sustained recovery at t0 + 7000ms (1500ms > 1000ms grace period -> emits RECOVERY event)
      const r7 = tracker.recordObservation(attemptId, 'LOOKING_AWAY', false, t0 + 7000, {}, null, config);
      expect(r7.phase).toBe('RECOVERED');
      expect(r7.transition).toBe('RECOVERED');
      expect(r7.shouldEmitEvent).toBe(true);
      expect(r7.severity).toBe('INFO');
      expect(r7.durationMs).toBe(5200); // Total active duration
      expect(r7.eventToEmit?.isRecovery).toBe(true);
    });
  });

  describe('3. Configurable Thresholds', () => {
    it('supports immediate activation when minDurationMs is 0', () => {
      const res = evaluateTemporalTransition(
        null,
        {
          attemptId,
          conditionType: 'CAMERA_LOST',
          isConditionActive: true,
          observedAt: 1000,
        },
        { minDurationMs: 0 }
      );

      expect(res.phase).toBe('ACTIVE');
      expect(res.transition).toBe('CONDITION_BEGAN');
      expect(res.shouldEmitEvent).toBe(true);
      expect(res.severity).toBe('HIGH');
    });

    it('respects custom escalation rules and durations', () => {
      const state: ConditionState = {
        attemptId,
        conditionType: 'POSSIBLE_SPEECH',
        phase: 'ACTIVE',
        startedAt: 1000,
        lastObservedAt: 3000,
        lastActiveAt: 3000,
        currentDurationMs: 2000,
        isIncidentEmitted: true,
        currentSeverity: 'LOW',
        metadata: {},
      };

      const res = evaluateTemporalTransition(
        state,
        {
          attemptId,
          conditionType: 'POSSIBLE_SPEECH',
          isConditionActive: true,
          observedAt: 11000, // 10,000ms later
        },
        {
          minDurationMs: 1000,
          escalationTiers: [{ durationMs: 8000, severity: 'CRITICAL' }],
        }
      );

      expect(res.transition).toBe('ESCALATED');
      expect(res.severity).toBe('CRITICAL');
      expect(res.durationMs).toBe(10000);
    });
  });

  describe('4. Tracker State Management', () => {
    it('tracks multiple concurrent conditions per attempt independently', () => {
      tracker.recordObservation(attemptId, 'LOOKING_AWAY', true, 1000, {}, null, { minDurationMs: 0 });
      tracker.recordObservation(attemptId, 'POSSIBLE_SPEECH', true, 1200, {}, null, { minDurationMs: 0 });

      const active = tracker.getActiveConditions(attemptId);
      expect(active).toHaveLength(2);
      expect(active.map((c) => c.conditionType).sort()).toEqual(['LOOKING_AWAY', 'POSSIBLE_SPEECH']);

      tracker.resolveCondition(attemptId, 'LOOKING_AWAY', 2500);
      const remainingActive = tracker.getActiveConditions(attemptId);
      expect(remainingActive).toHaveLength(1);
      expect(remainingActive[0].conditionType).toBe('POSSIBLE_SPEECH');

      tracker.resetAttempt(attemptId);
      expect(tracker.getActiveConditions(attemptId)).toHaveLength(0);
    });
  });
});
