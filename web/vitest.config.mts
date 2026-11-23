import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import path from 'path';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  Object.assign(process.env, env);

  return {
    test: {
      environment: 'node',
      globals: true,
      env: { BIOMETRIC_ENCRYPTION_KEY: env.BIOMETRIC_ENCRYPTION_KEY || 'f9'.repeat(32) },
      fileParallelism: false,
      maxWorkers: 1,
      globalSetup: ['./src/tests/global-setup.ts'],
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
  };
});
