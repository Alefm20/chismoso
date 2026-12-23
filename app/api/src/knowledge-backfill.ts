import { NestFactory } from '@nestjs/core';
import { TenantDb } from './core/prisma/tenant-db.js';
import { KnowledgeProjector } from './modules/knowledge/knowledge.projector.js';
import { WorkerModule } from './worker.module.js';

// Backfill del cerebro (DEC-064): proyecta lo que Chismoso ya sabe de
// cada empresa activa.
// Idempotente: `npm run knowledge:backfill` se puede repetir.
const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['log', 'error', 'warn'] });
for (const tenantId of await app.get(TenantDb).activeTenantIds()) {
  console.log(JSON.stringify({ tenantId, ...(await app.get(KnowledgeProjector).projectAll(tenantId)) }));
}
await app.close();
