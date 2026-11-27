import type { PoolClient } from 'pg';
import type { InstitutionSummary } from './auth';
import { getDatabasePool } from './db';
import { hashPassword } from './password';
import { ServiceError } from './service-error';

export async function isPlatformOperator(userId: string) {
  const { rows } = await getDatabasePool().query(
    `SELECT 1 FROM platform_operators p JOIN users u ON u.id = p.user_id
      WHERE p.user_id = $1 AND u.role = 'ADMIN' AND u.status = 'ACTIVE'`,
    [userId],
  );
  return rows.length > 0;
}

export async function listPlatformInstitutions() {
  const { rows } = await getDatabasePool().query<InstitutionSummary>(
    'SELECT id, name, slug FROM institutions ORDER BY LOWER(name), slug',
  );
  return rows;
}

type InstitutionInput = {
  name?: unknown;
  slug?: unknown;
  adminName?: unknown;
  adminEmail?: unknown;
  adminPassword?: unknown;
};

function field(value: unknown, label: string, maxLength: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new ServiceError(`${label} must contain 1 to ${maxLength} characters.`);
  }
  return value.trim();
}

async function insertInstitution(client: PoolClient, input: InstitutionInput, operatorId?: string) {
  const name = field(input.name, 'Institution name', 255);
  const slug = field(input.slug, 'Institution slug', 100).toLowerCase();
  const adminName = field(input.adminName, 'Administrator name', 255);
  const adminEmail = field(input.adminEmail, 'Administrator email', 255).toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new ServiceError('Use letters, numbers, and single hyphens in the institution slug.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    throw new ServiceError('Enter a valid administrator email.');
  }
  if (typeof input.adminPassword !== 'string' || input.adminPassword.trim().length < 12 || input.adminPassword.length > 256) {
    throw new ServiceError('The administrator password must contain 12 to 256 characters.');
  }

  const existing = await client.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [adminEmail]);
  if (existing.rows.length) throw new ServiceError('This email already belongs to a DI Test account.', 409);

  const passwordHash = await hashPassword(input.adminPassword);
  const { rows: [institution] } = await client.query<InstitutionSummary>(
    'INSERT INTO institutions (name, slug) VALUES ($1, $2) RETURNING id, name, slug',
    [name, slug],
  );
  const { rows: [admin] } = await client.query<{ id: string }>(
    `INSERT INTO users (institution_id, name, email, password_hash, role, status)
     VALUES ($1, $2, $3, $4, 'ADMIN', 'ACTIVE') RETURNING id`,
    [institution.id, adminName, adminEmail, passwordHash],
  );

  await client.query(
    `INSERT INTO platform_institution_creations (institution_id, operator_id, first_admin_id)
     VALUES ($1, $2, $3)`,
    [institution.id, operatorId ?? admin.id, admin.id],
  );

  return { institution, adminId: admin.id };
}

export async function createPlatformInstitution(operatorId: string, input: InstitutionInput) {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const permission = await client.query(
      `SELECT 1 FROM platform_operators p JOIN users u ON u.id = p.user_id
        WHERE p.user_id = $1 AND u.role = 'ADMIN' AND u.status = 'ACTIVE' FOR SHARE OF p, u`,
      [operatorId],
    );
    if (!permission.rows.length) throw new ServiceError('Platform operator access is required.', 403);
    const { institution } = await insertInstitution(client, input, operatorId);
    await client.query('COMMIT');
    return institution;
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '23505') {
      throw new ServiceError('The institution slug or administrator email is already in use.', 409);
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Run only from the operator CLI, which has direct access to the application database. */
export async function grantPlatformOperator(adminEmail: string, newInstitution?: InstitutionInput) {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    let adminId: string;
    if (newInstitution) {
      ({ adminId } = await insertInstitution(client, { ...newInstitution, adminEmail }));
    } else {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE LOWER(email) = $1 AND role = 'ADMIN' AND status = 'ACTIVE' FOR SHARE`,
        [field(adminEmail, 'Administrator email', 255).toLowerCase()],
      );
      if (rows.length !== 1) throw new ServiceError('Supply the email of an active institution administrator.');
      adminId = rows[0].id;
    }
    await client.query('INSERT INTO platform_operators (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [adminId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
