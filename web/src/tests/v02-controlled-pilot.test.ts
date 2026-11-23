import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import { runPilotSimulation } from '../scripts/run-pilot-simulation';
import { initDatabase } from '@/lib/db-schema';

describe('DI Test v0.2 Phase 4: Controlled Institutional Pilot Simulation', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = getDatabasePool();
    await initDatabase(pool);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  it('successfully completes the multi-candidate institutional pilot simulation', async () => {
    const report = await runPilotSimulation(pool);

    expect(report).toBeDefined();
    expect(report.totalCandidates).toBe(5);
    expect(report.completedAttempts).toBe(5);
    expect(report.passRate).toBe(80.0);
    expect(report.averageScore).toBeGreaterThan(30);
    expect(report.incidentsLogged).toBeGreaterThanOrEqual(1);

    // Verify candidate scenarios
    const aarav = report.candidateResults.find((c) => c.name === 'Aarav Mehta');
    expect(aarav).toBeDefined();
    expect(aarav?.score).toBe(50);
    expect(aarav?.passed).toBe(true);

    const ananya = report.candidateResults.find((c) => c.name === 'Ananya Iyer');
    expect(ananya).toBeDefined();
    expect(ananya?.score).toBe(15);
    expect(ananya?.passed).toBe(false);

    const rohan = report.candidateResults.find((c) => c.name === 'Rohan Verma');
    expect(rohan).toBeDefined();
    expect(rohan?.passed).toBe(true);

    const vikram = report.candidateResults.find((c) => c.name === 'Vikram Singh');
    expect(vikram).toBeDefined();
    expect(vikram?.integrityScore).toBeLessThan(100);
    expect(vikram?.passed).toBe(true);
  }, 30000);
});
