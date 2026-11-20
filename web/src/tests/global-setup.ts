import { spawn, ChildProcess } from 'child_process';
import path from 'path';

let faceServiceProc: ChildProcess | null = null;

export async function setup() {
  const url = process.env.FACE_SERVICE_URL || 'http://localhost:8000';

  // 1. Check if face-service is already responding
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) });
    if (res.ok) {
      return;
    }
  } catch {
    // Not running; proceed to start
  }

  // 2. Start face-service microservice
  const repoRoot = path.resolve(__dirname, '../../..');
  const pythonBin = path.join(repoRoot, 'face-service/.venv/bin/python');
  const appScript = path.join(repoRoot, 'face-service/app.py');

  faceServiceProc = spawn(pythonBin, [appScript, '8000'], {
    cwd: path.join(repoRoot, 'face-service'),
    env: {
      ...process.env,
      FACE_PROVIDER: 'buffalo_l',
      ENFORCE_FACE_AUTH: 'false',
    },
    stdio: 'ignore',
  });

  // Poll until ready (up to 15s)
  const startTime = Date.now();
  while (Date.now() - startTime < 15000) {
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) {
        return;
      }
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  throw new Error('Timed out waiting for face-service to become healthy during test setup.');
}

export async function teardown() {
  if (faceServiceProc) {
    faceServiceProc.kill('SIGTERM');
    faceServiceProc = null;
  }
}
