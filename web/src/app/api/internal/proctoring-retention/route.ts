import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { applyPrivacyRetention, migrateLegacyBiometrics } from '@/lib/biometric-privacy';
import { getDatabasePool } from '@/lib/db';

let running = false;

export async function POST(request: Request) {
  const configured = process.env.DI_INTERNAL_RETENTION_TOKEN;
  const provided = request.headers.get('X-DI-Retention-Token');
  if (!configured || !provided || !/^[0-9a-f]{64}$/.test(provided) || provided.length !== configured.length ||
      !timingSafeEqual(Buffer.from(provided), Buffer.from(configured))) {
    return new Response(null, { status: 404 });
  }
  if (running) return new Response(null, { status: 409 });
  running = true;
  try {
    const { rows } = await getDatabasePool().query('SELECT id FROM institutions ORDER BY id');
    let failed = 0;
    for (const { id } of rows) {
      try {
        await applyPrivacyRetention(id);
        if (process.env.BIOMETRIC_ENCRYPTION_KEY) await migrateLegacyBiometrics(id);
      } catch {
        failed += 1;
      }
    }
    return NextResponse.json({ institutions: rows.length, failed }, { status: failed ? 503 : 200 });
  } finally {
    running = false;
  }
}
