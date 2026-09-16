import { seedDatabase } from '../lib/db-schema';
import { closeDatabasePool } from '../lib/db';

async function main() {
  console.log('🌱 Seeding database...');
  try {
    await seedDatabase();
    console.log('✅ Database seeded successfully!');
  } catch (err) {
    console.error('❌ Failed to seed database:', err);
    process.exit(1);
  } finally {
    await closeDatabasePool();
  }
}

main();
