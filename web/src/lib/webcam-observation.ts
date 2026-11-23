import { createHash } from 'node:crypto';
import { biometricsServiceUrl, type EvidenceMode } from './biometric-privacy';
import { ServiceError } from './cbt-service';
import { getDatabasePool } from './db';
import { DEFAULT_TEMPORAL_THRESHOLDS, isProctoringFeatureEnabled } from './proctoring-config';
import { createProctoringEvent } from './proctoring-service';
import { claimProctoringState } from './shared-proctoring-state';
import { attachEvidence } from './proctor-evidence';
import { evaluateTemporalTransition, type ConditionState } from './proctoring-temporal';

const signals = [
  'FACE_PRESENT', 'FACE_ABSENT', 'MULTIPLE_FACES', 'CAMERA_LOST',
  'LOOKING_AWAY', 'HEAD_TILT', 'POSSIBLE_SPEECH',
] as const;
type Signal = typeof signals[number];
type Pose = { pitch: number; yaw: number; roll: number };
type Frame = {
  faceCount: number;
  confidence: number | null;
  pose: Pose | null;
  mouthOpening: number | null;
};
type ObservationResult = {
  enabled: boolean; active: boolean; evidenceMode?: EvidenceMode; clipEventIds?: string[]; superseded?: boolean;
};

type Sample = { kind: 'frame'; image: string } | { kind: 'camera-unavailable' };

interface AttemptObservation {
  lastSampleAt: number;
  lastCameraAt?: number;
  lastMouthOpening: number | null;
  conditions: Partial<Record<Signal, ConditionState>>;
  lastJobId?: string;
}

const attempts = new Map<string, AttemptObservation>();
const busy = new Set<string>();
const idleStateMs = 60_000;
let lastPruneAt = 0;

function configuredNumber(name: string, min: number, max: number): number | null {
  const raw = process.env[name];
  if (!raw?.trim()) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

export function webcamSamplingInterval() {
  return configuredNumber('PROCTORING_SAMPLE_INTERVAL_MS', 500, 5000) ?? 1000;
}

async function measureFrame(image: string, includeLandmarks: boolean): Promise<Frame> {
  const url = biometricsServiceUrl();
  try {
    const response = await fetch(`${url}/observe`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.FACE_SERVICE_SECRET || 'di-test-internal-face-secret-v052'}`,
      },
      body: JSON.stringify({ image, include_landmarks: includeLandmarks }),
      signal: AbortSignal.timeout(2500),
    });
    if (response.status === 400) throw new ServiceError('Invalid webcam frame.', 400);
    if (!response.ok) throw new Error('Face service error');
    return await response.json() as Frame;
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError('Webcam observations are temporarily unavailable.', 503);
  }
}

export async function recordWebcamSample(
  attemptId: string,
  institutionId: string,
  studentId: string,
  sample: Sample,
  job?: { id: string; receivedAt: Date; evidenceMode: EvidenceMode },
): Promise<ObservationResult> {
  if (!isProctoringFeatureEnabled()) return { enabled: false, active: false };

  const pool = getDatabasePool();
  const { rows: [attempt] } = await pool.query(
    `SELECT CASE WHEN $4::timestamptz IS NULL
              THEN a.status = 'IN_PROGRESS' AND NOT a.is_disqualified AND a.expires_at > NOW()
              ELSE $4 <= a.expires_at AND (a.submitted_at IS NULL OR $4 <= a.submitted_at)
            END AS active,
            COALESCE(p.evidence_mode, 'metadata') AS "evidenceMode"
       FROM exam_attempts a LEFT JOIN proctoring_privacy_policies p ON p.institution_id = a.institution_id
      WHERE a.id = $1 AND a.institution_id = $2 AND a.student_id = $3`,
    [attemptId, institutionId, studentId, job?.receivedAt ?? null]
  );
  if (!attempt) throw new ServiceError('Attempt not found.', 404);
  if (!attempt.active) {
    attempts.delete(attemptId);
    return { enabled: true, active: false };
  }

  if (job && attempt.evidenceMode !== job.evidenceMode) {
    throw new ServiceError('Webcam evidence policy changed before analysis.', 409);
  }
  const yawLimit = configuredNumber('PROCTORING_MAX_YAW_DEG', 1, 90);
  const pitchLimit = configuredNumber('PROCTORING_MAX_PITCH_DEG', 1, 90);
  const rollLimit = configuredNumber('PROCTORING_MAX_ROLL_DEG', 1, 90);
  const mouthDelta = configuredNumber('PROCTORING_MOUTH_MOVEMENT_DELTA', 0.001, 1);
  const needsLandmarks = [yawLimit, pitchLimit, rollLimit, mouthDelta].some(value => value !== null);
  // Inference for queued frames runs outside the observation-state lease.
  const measured = job && sample.kind === 'frame' ? await measureFrame(sample.image, needsLandmarks) : null;
  const shared = await claimProctoringState<AttemptObservation>(
    'webcam', attemptId, institutionId, studentId, idleStateMs,
  );
  if (!shared && busy.has(attemptId)) {
    throw new ServiceError('A webcam sample was received too recently.', 429);
  }
  if (!shared) busy.add(attemptId);

  const observedAt = job?.receivedAt.getTime() ?? shared?.now ?? Date.now();
  const separateCamera = process.env.WEBCAM_QUEUE_ENABLED === 'true';
  const cameraOnly = separateCamera && sample.kind === 'camera-unavailable';
  const interval = webcamSamplingInterval();
  let state = shared ? shared.value : attempts.get(attemptId);

  try {
    if (!shared && observedAt - lastPruneAt >= idleStateMs) {
      lastPruneAt = observedAt;
      for (const [id, previous] of attempts) {
        if (!busy.has(id) && observedAt - Math.max(previous.lastSampleAt, previous.lastCameraAt ?? 0) >= idleStateMs) attempts.delete(id);
      }
    }
    if (job && state?.lastJobId === job.id) {
      await shared?.complete();
      return { enabled: true, active: true, evidenceMode: job.evidenceMode };
    }
    if (job && state && observedAt <= state.lastSampleAt) {
      await shared?.complete();
      return { enabled: true, active: true, superseded: true };
    }
    const lastObservedAt = cameraOnly ? state?.lastCameraAt : state?.lastSampleAt;
    if (lastObservedAt && observedAt - lastObservedAt < interval / 2) {
      throw new ServiceError('A webcam sample was received too recently.', 429);
    }
    if (!state || (!separateCamera && observedAt - state.lastSampleAt > interval * 3)) {
      state = { lastSampleAt: separateCamera ? 0 : observedAt, lastMouthOpening: null, conditions: {} };
      if (!shared) attempts.set(attemptId, state);
    }

    const frame = measured ?? (sample.kind === 'frame' ? await measureFrame(sample.image, needsLandmarks) : null);
    const clipEventIds: string[] = [];
    const evidenceMode: EvidenceMode = attempt.evidenceMode;
    const pose = frame?.pose;
    const lookingAway = Boolean(pose && (
      (yawLimit !== null && Math.abs(pose.yaw) >= yawLimit) ||
      (pitchLimit !== null && Math.abs(pose.pitch) >= pitchLimit)
    ));
    const excessiveTilt = Boolean(pose && rollLimit !== null && Math.abs(pose.roll) >= rollLimit);
    const mouth = lookingAway || excessiveTilt ? null : (frame?.mouthOpening ?? null);
    const previousMouth = separateCamera && observedAt - state.lastSampleAt > interval * 3
      ? null : state.lastMouthOpening;
    const observations: Record<Signal, boolean> = {
      FACE_PRESENT: frame?.faceCount === 1,
      FACE_ABSENT: frame?.faceCount === 0,
      MULTIPLE_FACES: (frame?.faceCount ?? 0) > 1,
      CAMERA_LOST: sample.kind === 'camera-unavailable',
      LOOKING_AWAY: lookingAway,
      HEAD_TILT: excessiveTilt,
      POSSIBLE_SPEECH: mouthDelta !== null && mouth !== null && previousMouth !== null &&
        Math.abs(mouth - previousMouth) >= mouthDelta,
    };

    const now = new Date(observedAt);
    const cameraIsCurrent = !state.lastCameraAt || observedAt >= state.lastCameraAt;
    for (const type of signals) {
      const camera = type === 'CAMERA_LOST';
      if (separateCamera && ((cameraOnly && !camera) || (camera && !cameraIsCurrent))) continue;
      const lastSignalAt = camera ? state.lastCameraAt : state.lastSampleAt;
      const previous = separateCamera && (!lastSignalAt || observedAt - lastSignalAt > interval * 3)
        ? null : state.conditions[type] ?? null;
      const config = DEFAULT_TEMPORAL_THRESHOLDS[type] ?? DEFAULT_TEMPORAL_THRESHOLDS.DEFAULT;
      const minDurationMs = configuredNumber(`PROCTORING_${type}_MIN_DURATION_MS`, 1, 120_000)
        ?? config.minDurationMs;
      const result = evaluateTemporalTransition(previous, {
        attemptId,
        conditionType: type,
        isConditionActive: observations[type],
        observedAt,
        // Detector confidence describes face presence only.
        confidence: type === 'FACE_PRESENT' || type === 'MULTIPLE_FACES' ? frame?.confidence : null,
        metadata: {
          observationSource: type === 'CAMERA_LOST' ? 'browser-camera' : 'webcam-analysis',
          ...((type === 'HEAD_TILT' || type === 'LOOKING_AWAY') && pose ? { pose } : {}),
        },
      }, {
        minDurationMs,
        escalationTiers: config.escalationTiers?.filter(tier => tier.durationMs >= minDurationMs),
      });
      const event = result.eventToEmit;
      if (event) {
        const key = createHash('sha256')
          .update(`${type}:${result.updatedState.startedAt}:${event.metadata.transition}:${event.severity}`)
          .digest('hex');
        const saved = await createProctoringEvent({
          ...event,
          attemptId,
          occurredAt: now,
          idempotencyKey: `webcam-${key}`,
        }, { role: 'STUDENT', institutionId, userId: studentId, isTrustedService: true }, pool, job?.receivedAt);
        if (sample.kind === 'frame' && type !== 'FACE_PRESENT' &&
            event.metadata.transition === 'THRESHOLD_CROSSED' && saved.event) {
          if (evidenceMode === 'snapshot' && !saved.event.evidenceId) {
            const stored = await attachEvidence(institutionId, studentId, saved.event.id, 'snapshot',
              Buffer.from(sample.image.split(',')[1], 'base64'), job?.receivedAt);
            if (!stored) throw new ServiceError('Required snapshot could not be stored.', 503);
          } else if (evidenceMode === 'clip' && !saved.isDuplicate) {
            clipEventIds.push(saved.event.id);
          }
        }
      }
      state.conditions[type] = result.updatedState;
    }
    if (!cameraOnly) {
      state.lastSampleAt = observedAt;
      state.lastMouthOpening = mouth;
      state.lastJobId = job?.id;
    }
    if (separateCamera && cameraIsCurrent) state.lastCameraAt = observedAt;
    await shared?.complete(state);
    return { enabled: true, active: true, evidenceMode, clipEventIds };
  } catch (error) {
    await shared?.complete().catch(() => {});
    throw error;
  } finally {
    if (!shared) busy.delete(attemptId);
  }
}
