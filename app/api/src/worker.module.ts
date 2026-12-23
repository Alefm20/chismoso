import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { FxWorkerModule } from './modules/fx/stale-rates.worker.js';
import { ScheduleModule } from '@nestjs/schedule';
import { AuditModule } from './core/audit/audit.module.js';
import { CollectionWorkerModule } from './modules/collection/collection.module.js';
import { KnowledgeModule, KnowledgeWorkerModule } from './modules/knowledge/knowledge.module.js';
import { HealthWorkerModule } from './core/health/health.module.js';
import { JobsService } from './core/jobs/jobs.service.js';
import { PrismaModule } from './core/prisma/prisma.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { StoreWorkerModule } from './modules/store/store.module.js';
import { StudyWorkerModule } from './modules/study/study.module.js';
import { AgentRunsWorkerModule } from './modules/agent-runs/agent-runs.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuditModule,
    KnowledgeModule,
    KnowledgeWorkerModule,
    NotificationsModule,
    AgentRunsWorkerModule,
    HealthWorkerModule,
    StoreWorkerModule,
    CollectionWorkerModule,
    StudyWorkerModule,
    FxWorkerModule,
  ],
  providers: [JobsService],
})
export class WorkerModule {}
