import { describe, expect, it } from 'vitest';
import { isSafeRequestOrigin, parseCookies } from '@/lib/auth';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';

const request = (headers: Record<string, string>, method = 'POST') =>
  new Request('https://exam.example/api/auth/logout', { method, headers });

describe('state-changing request origin', () => {
  it('ignores malformed cookie encoding', () => {
    expect(parseCookies('di_session=%xx')).toEqual({});
  });
  it('allows same-origin browser requests and origin-less API clients', () => {
    expect(isSafeRequestOrigin(request({ origin: 'https://exam.example' }))).toBe(true);
    expect(isSafeRequestOrigin(request({}))).toBe(true);
  });
  it('rejects cross-origin and malformed origins and cross-site fetch metadata', () => {
    for (const headers of [
      { origin: 'https://evil.example' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
    ] as Record<string, string>[]) expect(isSafeRequestOrigin(request(headers))).toBe(false);
  });
  it('rejects cross-origin login and logout before processing', async () => {
    expect((await login(request({ origin: 'https://evil.example' }))).status).toBe(403);
    expect((await logout(request({ origin: 'https://evil.example' }))).status).toBe(403);
  });
});
