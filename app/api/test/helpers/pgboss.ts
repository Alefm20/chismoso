import { execFileSync } from 'node:child_process';
import { testDbMigrateUrl } from '../db/helpers.js';

/** Instala las tablas de pg-boss para chismoso_api, sin tocar la contraseña del rol. */
export function ensurePgBoss(): void {
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: testDbMigrateUrl() };
  delete env.DATABASE_URL_MIGRATE;
  delete env.DB_API_PASSWORD;
  execFileSync('node', ['prisma/ensure-api-role.mjs'], { env, stdio: 'ignore' });
}
