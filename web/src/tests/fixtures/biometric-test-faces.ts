import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

interface BiometricTestFaces {
  candidateAPhoto: string;
  candidateAMatchSnapshot: string;
  impostorSnapshot: string;
  printAttackSnapshot: string;
  videoAttackSnapshot: string;
  noisePhoto: string;
  darkPhoto: string;
  blankPhoto: string;
}

let fixtures: BiometricTestFaces | undefined;

export function loadBiometricTestFaces(): BiometricTestFaces {
  if (!fixtures) {
    const cwd = fileURLToPath(new URL('../../../../face-service/', import.meta.url));
    const result = execFileSync('./.venv/bin/python', ['-B', 'generate_test_fixtures.py'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, FACE_PROVIDER: 'buffalo_l' },
    });
    fixtures = JSON.parse(result) as BiometricTestFaces;
  }
  return fixtures;
}
