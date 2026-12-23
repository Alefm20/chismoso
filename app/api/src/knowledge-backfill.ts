import { NestFactory } from '@nestjs/core';
import { KnowledgeProjector } from './modules/knowledge/knowledge.projector.js';
import { WorkerModule } from './worker.module.js';

// Backfill del cerebro (DEC-064): proyecta lo que Chismoso ya sabe.
// Idempotente: `npm run knowledge:backfill` se puede repetir.
const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['log', 'error', 'warn'] });
const result = await app.get(KnowledgeProjector).projectAll();
console.log(JSON.stringify(result));
await app.close();
