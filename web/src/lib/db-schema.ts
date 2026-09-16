import { Pool } from 'pg';
import { getDatabasePool } from './db';
import { hashPassword } from './password';

export const INSTITUTION_A_ID = 'a0000000-0000-0000-0000-000000000001';
export const INSTITUTION_B_ID = 'b0000000-0000-0000-0000-000000000002';

export const USER_ADMIN_A_ID = 'a0000000-0000-0000-0000-000000000011';
export const USER_TEACHER_A_ID = 'a0000000-0000-0000-0000-000000000012';
export const USER_STUDENT_A_ID = 'a0000000-0000-0000-0000-000000000013';
export const USER_STUDENT_A2_ID = 'a0000000-0000-0000-0000-000000000014';

export const USER_ADMIN_B_ID = 'b0000000-0000-0000-0000-000000000021';
export const USER_TEACHER_B_ID = 'b0000000-0000-0000-0000-000000000022';
export const USER_STUDENT_B_ID = 'b0000000-0000-0000-0000-000000000023';

export const DEFAULT_PASSWORD = 'Password123!';

export const DDL_SCHEMA = `
CREATE TABLE IF NOT EXISTS institutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  slug VARCHAR(100) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN', 'TEACHER', 'STUDENT')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_institution_id ON users(institution_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(128) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
`;

/**
 * Initializes database tables and indexes if they do not exist.
 */
export async function initDatabase(poolOverride?: Pool): Promise<void> {
  const pool = poolOverride || getDatabasePool();
  await pool.query(DDL_SCHEMA);
}

/**
 * Seeds the database with standard institutions and test accounts for Phase 02.
 */
export async function seedDatabase(poolOverride?: Pool): Promise<void> {
  const pool = poolOverride || getDatabasePool();
  await initDatabase(pool);

  // 1. Seed Institutions
  await pool.query(`
    INSERT INTO institutions (id, name, slug)
    VALUES 
      ($1, 'Apex Institute of Technology', 'apex-institute'),
      ($2, 'Beacon Coaching Academy', 'beacon-academy')
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      slug = EXCLUDED.slug,
      updated_at = NOW();
  `, [INSTITUTION_A_ID, INSTITUTION_B_ID]);

  // 2. Hash default password
  const defaultHash = await hashPassword(DEFAULT_PASSWORD);

  // 3. Seed Users for Institution A and Institution B
  const seedUsers = [
    {
      id: USER_ADMIN_A_ID,
      institution_id: INSTITUTION_A_ID,
      email: 'admin_a@apex.edu',
      name: 'Apex Administrator',
      role: 'ADMIN',
      password_hash: defaultHash,
    },
    {
      id: USER_TEACHER_A_ID,
      institution_id: INSTITUTION_A_ID,
      email: 'teacher_a@apex.edu',
      name: 'Apex Teacher',
      role: 'TEACHER',
      password_hash: defaultHash,
    },
    {
      id: USER_STUDENT_A_ID,
      institution_id: INSTITUTION_A_ID,
      email: 'student_a@apex.edu',
      name: 'Alice Student (Apex)',
      role: 'STUDENT',
      password_hash: defaultHash,
    },
    {
      id: USER_STUDENT_A2_ID,
      institution_id: INSTITUTION_A_ID,
      email: 'student_a2@apex.edu',
      name: 'Alan Student (Apex)',
      role: 'STUDENT',
      password_hash: defaultHash,
    },
    {
      id: USER_ADMIN_B_ID,
      institution_id: INSTITUTION_B_ID,
      email: 'admin_b@beacon.edu',
      name: 'Beacon Administrator',
      role: 'ADMIN',
      password_hash: defaultHash,
    },
    {
      id: USER_TEACHER_B_ID,
      institution_id: INSTITUTION_B_ID,
      email: 'teacher_b@beacon.edu',
      name: 'Beacon Teacher',
      role: 'TEACHER',
      password_hash: defaultHash,
    },
    {
      id: USER_STUDENT_B_ID,
      institution_id: INSTITUTION_B_ID,
      email: 'student_b@beacon.edu',
      name: 'Bob Student (Beacon)',
      role: 'STUDENT',
      password_hash: defaultHash,
    },
  ];

  for (const u of seedUsers) {
    await pool.query(`
      INSERT INTO users (id, institution_id, email, name, password_hash, role)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (id) DO UPDATE SET
        institution_id = EXCLUDED.institution_id,
        email = EXCLUDED.email,
        name = EXCLUDED.name,
        password_hash = EXCLUDED.password_hash,
        role = EXCLUDED.role,
        updated_at = NOW();
    `, [u.id, u.institution_id, u.email, u.name, u.password_hash, u.role]);
  }
}
