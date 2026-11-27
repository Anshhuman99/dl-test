import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';
import * as dbModule from '@/lib/db';

describe('API Route Integration Test: /api/health', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns HTTP 200 with healthy database details when connectivity is operational', async () => {
    vi.spyOn(dbModule, 'checkDatabaseHealth').mockResolvedValueOnce({
      healthy: true,
      query: 'SELECT 1 AS health_check',
      result: 1,
      latencyMs: 3,
    });

    const response = await GET(new NextRequest('http://localhost/api/health'));
    expect(response.status).toBe(200);

    const data = await response.json();
    expect(data.status).toBe('ok');
    expect(data.application).toBe('DI Test');
    expect(data.phase).toBe('scale-and-availability');
    expect(data.database).toEqual({
      status: 'connected',
      query: 'SELECT 1 AS health_check',
      result: 1,
      latencyMs: 3,
    });
    expect(data.timestamp).toBeDefined();
  });

  it('returns HTTP 503 with controlled error message when database connection fails', async () => {
    vi.spyOn(dbModule, 'checkDatabaseHealth').mockResolvedValueOnce({
      healthy: false,
      query: 'SELECT 1 AS health_check',
      error: 'Database connection refused: server is unreachable.',
    });

    const response = await GET(new NextRequest('http://localhost/api/health'));
    expect(response.status).toBe(503);

    const data = await response.json();
    expect(data.status).toBe('error');
    expect(data.application).toBe('DI Test');
    expect(data.phase).toBe('scale-and-availability');
    expect(data.database.status).toBe('disconnected');
    expect(data.database.error).toBe('Database connection refused: server is unreachable.');
  });
});
