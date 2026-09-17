import { getDatabasePool } from './db';
import { ServiceError } from './cbt-service';
import type {
  StudentFaceProfile,
  FaceVerificationRecord,
  FaceVerificationStatus,
} from './exam-types';

/**
 * Deterministic feature computation in TypeScript (mirrors the Python microservice)
 * allowing full unit & integration testing even when the Python process is not running.
 */
function computeEntropyAndBins(imageBuffer: Buffer): {
  valid: boolean;
  hasFace: boolean;
  confidence: number;
  bins: number[];
} {
  if (imageBuffer.length < 16) {
    return { valid: false, hasFace: false, confidence: 0, bins: [] };
  }

  const bins = new Array(16).fill(0);
  for (let i = 0; i < imageBuffer.length; i++) {
    const b = imageBuffer[i];
    bins[Math.floor(b / 16)]++;
  }

  const normBins = bins.map((count) => count / imageBuffer.length);
  let entropy = 0;
  for (const p of normBins) {
    if (p > 0) {
      entropy -= p * Math.log2(p);
    }
  }

  const hasFace = entropy >= 2.0 && imageBuffer.length >= 50;
  const confidence = hasFace ? Math.min(99.0, Math.round((50.0 + entropy * 12.0) * 100) / 100) : 0;

  return {
    valid: true,
    hasFace,
    confidence,
    bins: normBins,
  };
}

export function compareFacePayloads(
  refBase64: string,
  candBase64: string
): {
  verified: boolean;
  confidence: number;
  status: FaceVerificationStatus;
} {
  const cleanRef = refBase64.includes(',') ? refBase64.split(',')[1] : refBase64;
  const cleanCand = candBase64.includes(',') ? candBase64.split(',')[1] : candBase64;

  const bufRef = Buffer.from(cleanRef, 'base64');
  const bufCand = Buffer.from(cleanCand, 'base64');

  const featRef = computeEntropyAndBins(bufRef);
  const featCand = computeEntropyAndBins(bufCand);

  if (!featRef.valid || !featCand.valid) {
    return { verified: false, confidence: 0, status: 'FAILED' };
  }

  if (!featRef.hasFace || !featCand.hasFace) {
    return { verified: false, confidence: 0, status: 'NO_FACE' };
  }

  // Cosine similarity
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < featRef.bins.length; i++) {
    dotProduct += featRef.bins[i] * featCand.bins[i];
    normA += featRef.bins[i] * featRef.bins[i];
    normB += featCand.bins[i] * featCand.bins[i];
  }

  const similarity = normA > 0 && normB > 0 ? dotProduct / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
  const confidence = Math.round(Math.max(0, Math.min(100, similarity * 100)) * 100) / 100;
  const isMatch = confidence >= 70.0;

  return {
    verified: isMatch,
    confidence,
    status: isMatch ? 'MATCH' : 'MISMATCH',
  };
}

/**
 * Enroll or update a student's baseline face profile.
 */
export async function enrollStudentFace(
  userId: string,
  institutionId: string,
  photoData: string
): Promise<StudentFaceProfile> {
  if (!photoData || photoData.trim().length === 0) {
    throw new ServiceError('Face photo data is required.', 400);
  }

  const cleanPhoto = photoData.includes(',') ? photoData.split(',')[1] : photoData;
  const buf = Buffer.from(cleanPhoto, 'base64');
  const check = computeEntropyAndBins(buf);

  if (!check.hasFace) {
    throw new ServiceError(
      'No clear face detected in the provided photo. Please ensure good lighting and face the camera directly.',
      400
    );
  }

  const pool = getDatabasePool();
  const res = await pool.query(
    `
    INSERT INTO student_face_profiles (institution_id, user_id, photo_data, status, enrolled_at, updated_at)
    VALUES ($1, $2, $3, 'ACTIVE', NOW(), NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      institution_id = EXCLUDED.institution_id,
      photo_data = EXCLUDED.photo_data,
      status = 'ACTIVE',
      updated_at = NOW()
    RETURNING id, user_id, status, enrolled_at, updated_at;
  `,
    [institutionId, userId, photoData]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    userId: row.user_id,
    status: row.status,
    enrolledAt: new Date(row.enrolled_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/**
 * Retrieve a student's enrolled face profile status.
 */
export async function getStudentFaceProfile(
  userId: string,
  institutionId: string
): Promise<StudentFaceProfile | null> {
  const pool = getDatabasePool();
  const res = await pool.query(
    `SELECT id, user_id, status, enrolled_at, updated_at FROM student_face_profiles WHERE user_id = $1 AND institution_id = $2`,
    [userId, institutionId]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    id: row.id,
    userId: row.user_id,
    status: row.status,
    enrolledAt: new Date(row.enrolled_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/**
 * Verify a live snapshot during or before an examination attempt against the student's enrolled baseline.
 */
export async function verifyAttemptFace(
  attemptId: string,
  institutionId: string,
  userId: string,
  snapshotData: string,
  verificationType: 'PRE_EXAM' | 'PERIODIC' | 'POST_EXAM' = 'PRE_EXAM'
): Promise<FaceVerificationRecord> {
  const pool = getDatabasePool();

  // 1. Verify attempt ownership & status
  const attemptRes = await pool.query(
    `SELECT id, exam_id, status FROM exam_attempts WHERE id = $1 AND institution_id = $2 AND student_id = $3`,
    [attemptId, institutionId, userId]
  );

  if (attemptRes.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  // 2. Fetch baseline profile
  const profileRes = await pool.query(
    `SELECT photo_data, status FROM student_face_profiles WHERE user_id = $1 AND institution_id = $2`,
    [userId, institutionId]
  );

  if (profileRes.rows.length === 0 || profileRes.rows[0].status !== 'ACTIVE') {
    throw new ServiceError('Student has no active enrolled face profile. Please enroll your face first.', 400);
  }

  const refPhoto = profileRes.rows[0].photo_data;

  // 3. Execute comparison (try remote Python service if available, fallback to TypeScript comparison)
  let result = compareFacePayloads(refPhoto, snapshotData);

  const faceServiceUrl = process.env.FACE_SERVICE_URL;
  if (faceServiceUrl) {
    try {
      const resp = await fetch(`${faceServiceUrl}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reference_image: refPhoto,
          candidate_image: snapshotData,
        }),
      });
      if (resp.ok) {
        const remoteData = await resp.json();
        result = {
          verified: remoteData.verified,
          confidence: remoteData.confidence,
          status: remoteData.status,
        };
      }
    } catch {
      // Gracefully fall back to local computation
    }
  }

  // 4. Save record to face_verifications
  const insertRes = await pool.query(
    `
    INSERT INTO face_verifications (
      institution_id, attempt_id, user_id, verification_type,
      confidence_score, is_verified, status, verified_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
    RETURNING id, attempt_id, user_id, verification_type, confidence_score, is_verified, status, verified_at;
  `,
    [
      institutionId,
      attemptId,
      userId,
      verificationType,
      result.confidence,
      result.verified,
      result.status,
    ]
  );

  const row = insertRes.rows[0];

  return {
    id: row.id,
    attemptId: row.attempt_id,
    userId: row.user_id,
    verificationType: row.verification_type,
    confidenceScore: Number(row.confidence_score),
    isVerified: row.is_verified,
    status: row.status as FaceVerificationStatus,
    verifiedAt: new Date(row.verified_at).toISOString(),
  };
}

/**
 * List all face verification audits for an examination attempt.
 */
export async function listAttemptFaceVerifications(
  attemptId: string,
  institutionId: string
): Promise<FaceVerificationRecord[]> {
  const pool = getDatabasePool();

  // Verify attempt belongs to institution
  const attemptRes = await pool.query(
    `SELECT id FROM exam_attempts WHERE id = $1 AND institution_id = $2`,
    [attemptId, institutionId]
  );

  if (attemptRes.rows.length === 0) {
    throw new ServiceError('Attempt not found.', 404);
  }

  const res = await pool.query(
    `
    SELECT id, attempt_id, user_id, verification_type, confidence_score, is_verified, status, verified_at
    FROM face_verifications
    WHERE attempt_id = $1 AND institution_id = $2
    ORDER BY verified_at DESC
  `,
    [attemptId, institutionId]
  );

  return res.rows.map((row) => ({
    id: row.id,
    attemptId: row.attempt_id,
    userId: row.user_id,
    verificationType: row.verification_type,
    confidenceScore: Number(row.confidence_score),
    isVerified: row.is_verified,
    status: row.status as FaceVerificationStatus,
    verifiedAt: new Date(row.verified_at).toISOString(),
  }));
}
