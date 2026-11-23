import { publishProctoringEvents, redisProctoringEnabled } from './proctoring-pubsub';
import { auditPrivacy, openBiometric, sealBiometric } from './biometric-privacy';
import { ServiceError } from './cbt-service';
import { getDatabasePool } from './db';

export const maxClipBytes = 2_000_000;
export const clipDurationMs = 3000;
type EvidenceKind = 'snapshot' | 'clip';

// Chromium uses SimpleBlocks or BlockGroups for VP8 video, depending on the source.
function elements(data: Buffer, start: number, end: number, allowUnknown = false) {
  const result: { id: number; start: number; end: number }[] = [];
  while (start < end) {
    function vint(isId: boolean) {
      const first = data[start];
      if (!first) throw new Error('Invalid EBML integer');
      const width = Math.clz32(first) - 23;
      if (width > (isId ? 4 : 8) || start + width > end) throw new Error('Truncated EBML integer');
      let value = BigInt(isId ? first : first & (0xff >> width));
      for (let i = 1; i < width; i++) value = (value << BigInt(8)) | BigInt(data[start + i]);
      start += width;
      if (!isId && value === (BigInt(1) << BigInt(width * 7)) - BigInt(1)) return null;
      if (value > BigInt(end) && !isId) throw new Error('Invalid EBML length');
      return Number(value);
    }
    const id = vint(true)!;
    const size = vint(false);
    if (size === null && (!allowUnknown || (id !== 0x18538067 && id !== 0x1f43b675))) {
      throw new Error('Unexpected streaming element');
    }
    const elementEnd = size === null ? end : start + size;
    if (elementEnd > end) throw new Error('Truncated EBML element');
    result.push({ id, start, end: elementEnd });
    start = elementEnd;
  }
  return result;
}

function validShortClip(data: Buffer) {
  try {
    if (data.length > maxClipBytes) return false;
    const [header, container, ...rest] = elements(data, 0, data.length, true);
    if (rest.length || header?.id !== 0x1a45dfa3 || container?.id !== 0x18538067) return false;
    const children = elements(data, container.start, container.end, true);
    const info = children.find(item => item.id === 0x1549a966);
    const tracks = children.find(item => item.id === 0x1654ae6b);
    if (!tracks) return false;
    const entries = elements(data, tracks.start, tracks.end);
    if (entries.length !== 1 || entries[0].id !== 0xae) return false;
    const track = elements(data, entries[0].start, entries[0].end);
    const codec = track.find(item => item.id === 0x86);
    const type = track.find(item => item.id === 0x83);
    if (!codec || data.toString('ascii', codec.start, codec.end) !== 'V_VP8' ||
        !type || type.end - type.start !== 1 || data[type.start] !== 1 ||
        track.some(item => item.id === 0x23314f || item.id === 0x537f)) return false;

    const infoFields = info ? elements(data, info.start, info.end) : [];
    const scale = infoFields.find(item => item.id === 0x2ad7b1);
    if (scale && (scale.end - scale.start > 4 || data.readUIntBE(scale.start, scale.end - scale.start) !== 1_000_000)) return false;
    const maxDuration = clipDurationMs + 1500;
    const duration = infoFields.find(item => item.id === 0x4489);
    if (duration) {
      const width = duration.end - duration.start;
      const declared = width === 4 ? data.readFloatBE(duration.start)
        : width === 8 ? data.readDoubleBE(duration.start) : NaN;
      if (!Number.isFinite(declared) || declared < 0 || declared > maxDuration) return false;
    }
    let count = 0;
    let last = -1;
    for (const cluster of children.filter(item => item.id === 0x1f43b675)) {
      const parts = elements(data, cluster.start, cluster.end);
      const stamp = parts.find(item => item.id === 0xe7);
      if (!stamp || stamp.end - stamp.start < 1 || stamp.end - stamp.start > 4) return false;
      const time = data.readUIntBE(stamp.start, stamp.end - stamp.start);
      for (const part of parts) {
        if (part.id !== 0xa3 && part.id !== 0xa0) continue;
        const fields = part.id === 0xa0 ? elements(data, part.start, part.end) : [];
        const blocks = fields.filter(field => field.id === 0xa1);
        const blockDuration = fields.find(field => field.id === 0x9b);
        if (part.id === 0xa0 && (blocks.length !== 1 ||
            fields.some(field => ![0xa1, 0x75a1, 0xfb, 0x9b].includes(field.id)))) return false;
        const block = blocks[0] ?? part;
        if (block.end - block.start < 5 || data[block.start] !== 0x81 || (data[block.start + 3] & 0x06)) return false;
        const tick = time + data.readInt16BE(block.start + 1);
        const length = blockDuration ? data.readUIntBE(blockDuration.start, blockDuration.end - blockDuration.start) : 0;
        if (tick < last || tick < 0 || tick + length > maxDuration) return false;
        last = tick;
        count += 1;
      }
    }
    return count >= 2;
  } catch {
    return false;
  }
}

export async function attachEvidence(
  institutionId: string, studentId: string, eventId: string, kind: EvidenceKind, media: Buffer, acceptedObservationAt?: Date,
) {
  if (kind === 'clip' && !validShortClip(media)) throw new ServiceError('Upload a short, video-only WebM clip.', 400);
  const encrypted = sealBiometric(media, institutionId, eventId, kind);
  const { rowCount, rows } = await getDatabasePool().query(
    `WITH eligible AS (
       SELECT e.id, e.institution_id, a.exam_id FROM proctoring_events e
       JOIN exam_attempts a ON a.id = e.attempt_id AND a.institution_id = e.institution_id
       JOIN proctoring_privacy_policies p ON p.institution_id = e.institution_id
       WHERE e.id = $1 AND e.institution_id = $2 AND a.student_id = $3
         AND p.evidence_mode = $4
         AND e.metadata->>'observationSource' = 'webcam-analysis'
         AND e.metadata->>'transition' = 'THRESHOLD_CROSSED'
         AND e.event_type <> 'FACE_PRESENT'
         AND CASE WHEN $7::timestamptz IS NOT NULL AND $4 = 'snapshot'
               THEN $7 <= a.expires_at AND (a.submitted_at IS NULL OR $7 <= a.submitted_at)
               ELSE a.status = 'IN_PROGRESS' AND a.expires_at > NOW() END
         AND e.server_created_at > NOW() - interval '30 seconds'
       FOR SHARE OF p
     ), saved AS (
       INSERT INTO proctoring_evidence (event_id, institution_id, kind, payload)
       SELECT id, institution_id, $4, $5 FROM eligible
       ON CONFLICT (event_id, institution_id) DO NOTHING
       RETURNING event_id, institution_id
     ), linked AS (
       UPDATE proctoring_events e SET evidence_id = s.event_id,
         metadata = jsonb_set(e.metadata, '{evidenceChangedAt}', to_jsonb(clock_timestamp()))
       FROM saved s
       WHERE e.id = s.event_id AND e.institution_id = s.institution_id
       RETURNING e.*
     ), audit AS (
       INSERT INTO proctoring_privacy_audit (institution_id, actor_id, action, subject_id, detail)
       SELECT institution_id, $3, 'EVIDENCE_CAPTURED', id, jsonb_build_object('kind', $4::text) FROM linked
     ), notification AS (
     SELECT json_build_object(
       'examId', eligible.exam_id, 'institutionId', linked.institution_id,
       'id', linked.id, 'attemptId', linked.attempt_id, 'eventType', linked.event_type,
       'severity', linked.severity, 'durationMs', linked.duration_ms,
       'serverCreatedAt', linked.server_created_at, 'recovered', false, 'evidenceId', linked.evidence_id,
       'evidenceChangedAt', linked.metadata->>'evidenceChangedAt'
     )::text AS notification
     FROM linked JOIN eligible ON eligible.id = linked.id)
     SELECT notification, CASE WHEN NOT $6::boolean THEN pg_notify('di_proctoring_event', notification) END
     FROM notification`,
    [eventId, institutionId, studentId, kind, encrypted, redisProctoringEnabled(), acceptedObservationAt ?? null],
  );
  await publishProctoringEvents(rows);
  return Boolean(rowCount);
}

export async function retrieveEvidence(institutionId: string, actorId: string, eventId: string) {
  const db = getDatabasePool();
  const { rows: [evidence] } = await db.query(
    'SELECT kind, payload FROM proctoring_evidence WHERE institution_id = $1 AND event_id = $2',
    [institutionId, eventId],
  );
  if (!evidence) throw new ServiceError('Evidence not found.', 404);
  const media = openBiometric(evidence.payload, institutionId, eventId, evidence.kind);
  await auditPrivacy(institutionId, actorId, 'EVIDENCE_VIEWED', eventId, {}, db);
  return { contentType: evidence.kind === 'snapshot' ? 'image/jpeg' : 'video/webm', media: new Uint8Array(media) };
}

export async function deleteEvidence(institutionId: string, adminId: string, eventId: string) {
  const { rowCount, rows } = await getDatabasePool().query(
    `WITH deleted AS (
       DELETE FROM proctoring_evidence WHERE institution_id = $1 AND event_id = $3 RETURNING event_id
     ), unlinked AS (
       UPDATE proctoring_events SET evidence_id = NULL,
         metadata = jsonb_set(metadata, '{evidenceChangedAt}', to_jsonb(clock_timestamp()))
        WHERE institution_id = $1 AND id IN (SELECT event_id FROM deleted)
       RETURNING *
     ), audit AS (
       INSERT INTO proctoring_privacy_audit (institution_id, actor_id, action, subject_id)
       SELECT $1, $2, 'EVIDENCE_DELETED', event_id FROM deleted
     ), notification AS (
     SELECT json_build_object(
       'examId', a.exam_id, 'institutionId', e.institution_id,
       'id', e.id, 'attemptId', e.attempt_id, 'eventType', e.event_type,
       'severity', e.severity, 'durationMs', e.duration_ms, 'serverCreatedAt', e.server_created_at,
       'recovered', false, 'evidenceId', e.evidence_id, 'evidenceChangedAt', e.metadata->>'evidenceChangedAt'
     )::text AS notification
     FROM unlinked e JOIN exam_attempts a ON a.id = e.attempt_id AND a.institution_id = e.institution_id)
     SELECT notification, CASE WHEN NOT $4::boolean THEN pg_notify('di_proctoring_event', notification) END
     FROM notification`,
    [institutionId, adminId, eventId, redisProctoringEnabled()],
  );
  if (!rowCount) throw new ServiceError('Evidence not found.', 404);
  await publishProctoringEvents(rows);
}
