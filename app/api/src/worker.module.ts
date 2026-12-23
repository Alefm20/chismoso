import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { AuditModule } from './core/audit/audit.module.js';
import { KnowledgeModule, KnowledgeWorkerModule } from './modules/knowledge/knowledge.module.js';
import { CompanyEnrichmentWorkerModule } from './modules/company-enrichment/company-enrichment.module.js';
import { OfferResearchWorkerModule } from './modules/offer-research/offer-research.module.js';
import { MailSyncWorkerModule, SendQueueWorkerModule } from './modules/communications/communications.module.js';
import { DiscoveryModule } from './modules/sources/discovery.module.js';
import { JobsService } from './core/jobs/jobs.service.js';
import { PrismaModule } from './core/prisma/prisma.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { InterviewRemindersWorkerModule } from './modules/interviews/interviews.module.js';
import { AgentRunsWorkerModule } from './modules/agent-runs/agent-runs.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuditModule,
    KnowledgeModule,
    KnowledgeWorkerModule,
    DiscoveryModule,
    CompanyEnrichmentWorkerModule,
    OfferResearchWorkerModule,
    MailSyncWorkerModule,
    SendQueueWorkerModule,
    NotificationsModule,
    InterviewRemindersWorkerModule,
    AgentRunsWorkerModule,
  ],
  providers: [JobsService],
})
export class WorkerModule {}
