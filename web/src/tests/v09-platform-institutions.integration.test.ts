import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET as list, POST as create } from '@/app/api/platform/institutions/route';
import { POST as login } from '@/app/api/auth/login/route';
import { GET as listUsers } from '@/app/api/admin/users/route';
import { createSession } from '@/lib/auth';
import { closeDatabasePool, getDatabasePool } from '@/lib/db';
import { seedDatabase, USER_ADMIN_B_ID } from '@/lib/db-schema';
import { grantPlatformOperator } from '@/lib/platform-institutions';

describe('v0.9 platform institution onboarding', () => {
  const suffix = randomUUID();
  const ownerEmail = `owner-${suffix}@example.edu`;
  const college = {
    name: 'River Valley College',
    slug: `river-valley-${suffix}`,
    adminName: 'College Admin',
    adminEmail: `college-${suffix}@example.edu`,
    adminPassword: 'Integration test password',
  };
  const ownerSlug = `owner-${suffix}`;
  const pool = getDatabasePool();
  let operatorToken: string;
  let collegeAdminToken: string;

  beforeAll(async () => {
    await seedDatabase(pool);
    await grantPlatformOperator(ownerEmail, { ...college, name: 'Owner College', slug: ownerSlug });
    const { rows } = await pool.query('SELECT id FROM users WHERE email = $1', [ownerEmail]);
    operatorToken = await createSession(rows[0].id, pool);
    collegeAdminToken = await createSession(USER_ADMIN_B_ID, pool);
  });

  afterAll(async () => {
    try {
      await pool.query('DELETE FROM institutions WHERE slug IN ($1, $2, $3)', [ownerSlug, college.slug, `${college.slug}-duplicate`]);
    } finally {
      await closeDatabasePool();
    }
  });

  function request(path: string, token?: string, body?: object) {
    return new Request(`http://localhost${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    });
  }

  it('restricts the directory and institution creation to platform operators', async () => {
    expect((await list(request('/api/platform/institutions'))).status).toBe(401);
    expect((await list(request('/api/platform/institutions', collegeAdminToken))).status).toBe(403);
    expect((await create(request('/api/platform/institutions', collegeAdminToken, college))).status).toBe(403);
    expect((await list(request('/api/platform/institutions', operatorToken))).status).toBe(200);
  });

  it('provisions one college and administrator under concurrent creation requests', async () => {
    const results = await Promise.all([
      create(request('/api/platform/institutions', operatorToken, college)),
      create(request('/api/platform/institutions', operatorToken, college)),
    ]);
    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);

    const listing = await (await list(request('/api/platform/institutions', operatorToken))).json();
    const institution = listing.institutions.find((entry: { slug: string }) => entry.slug === college.slug);
    expect(institution.name).toBe(college.name);
    const audit = await pool.query('SELECT first_admin_id FROM platform_institution_creations WHERE institution_id = $1', [institution.id]);
    expect(audit.rowCount).toBe(1);

    const duplicate = await create(request('/api/platform/institutions', operatorToken, { ...college, slug: `${college.slug}-duplicate` }));
    expect(duplicate.status).toBe(409);
    const orphan = await pool.query('SELECT id FROM institutions WHERE slug = $1', [`${college.slug}-duplicate`]);
    expect(orphan.rowCount).toBe(0);

    const signedIn = await login(request('/api/auth/login', undefined, { email: college.adminEmail, password: college.adminPassword }));
    expect(signedIn.status).toBe(200);
    expect((await signedIn.json()).dashboardUrl).toBe('/dashboard/admin');
    const cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? '';
    const adminRequest = (path: string) => new Request(`http://localhost${path}`, { headers: { Cookie: cookie } });
    const users = await (await listUsers(adminRequest('/api/admin/users'))).json();
    expect(users.users.map((user: { email: string }) => user.email)).toEqual([college.adminEmail]);
    expect((await list(adminRequest('/api/platform/institutions'))).status).toBe(403);
  });
});
