import { closeDatabasePool, sanitizeDatabaseError } from '../lib/db';
import { grantPlatformOperator } from '../lib/platform-institutions';
import { ServiceError } from '../lib/service-error';

async function main() {
  const [email, option, ...extraArgs] = process.argv.slice(2);
  if (!email || (option && option !== '--new-institution') || extraArgs.length) {
    throw new ServiceError('Usage: npm run platform:grant -- <admin-email> [--new-institution]');
  }

  await grantPlatformOperator(email, option ? {
    name: process.env.DI_PLATFORM_INSTITUTION_NAME,
    slug: process.env.DI_PLATFORM_INSTITUTION_SLUG,
    adminName: process.env.DI_PLATFORM_ADMIN_NAME,
    adminPassword: process.env.DI_PLATFORM_ADMIN_PASSWORD,
  } : undefined);
  console.log('Platform operator access is ready. Sign in and select Manage colleges.');
}

main().catch((error: unknown) => {
  console.error(error instanceof ServiceError ? error.message : sanitizeDatabaseError(error));
  process.exitCode = 1;
}).finally(closeDatabasePool);
