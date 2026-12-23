import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

// Proceso worker (DEC-001): tareas en segundo plano, sin HTTP.
const app = await NestFactory.createApplicationContext(WorkerModule);
app.enableShutdownHooks();
