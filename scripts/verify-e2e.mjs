import { execSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'apps', 'api', 'prisma', 'migrations');

function run(cmd) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd: ROOT_DIR, stdio: 'inherit' });
}

try {
  run('node scripts/dev-infra.mjs up');

  const hasMigrations =
    existsSync(MIGRATIONS_DIR) &&
    readdirSync(MIGRATIONS_DIR).some((entry) => entry !== 'migration_lock.toml');

  if (!hasMigrations) {
    run('npm run prisma:migrate:dev --workspace=@sakurapay/api -- --name initial_foundation --skip-generate');
  } else {
    run('npm run prisma:migrate:deploy --workspace=@sakurapay/api');
  }

  run('npm run prisma:seed --workspace=@sakurapay/api');
  run('npm run test:api:e2e');
} finally {
  try {
    run('node scripts/dev-infra.mjs down');
  } catch (cleanupErr) {
    console.warn('[verify-e2e] Cleanup warning:', cleanupErr.message);
  }
}
