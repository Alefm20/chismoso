import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AssistantModule } from './modules/assistant/assistant.module.js';
import { AuditModule } from './core/audit/audit.module.js';
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js';
import { AuthModule } from './core/auth/auth.module.js';
import { HealthModule } from './core/health/health.module.js';
import { PrismaModule } from './core/prisma/prisma.module.js';
import { SummaryModule } from './modules/summary/summary.module.js';
import { SystemSettingsModule } from './core/system-settings/system-settings.module.js';
import { GoalsModule } from './modules/goals/goals.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { AgentRunsModule } from './modules/agent-runs/agent-runs.module.js';
import { TasksModule } from './core/tasks/tasks.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { FxModule } from './modules/fx/fx.module.js';
import { MarketModule } from './modules/market/market.module.js';
import { CollectionModule } from './modules/collection/collection.module.js';
import { StoreModule } from './modules/store/store.module.js';
import { StudyModule } from './modules/study/study.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuditModule,
    KnowledgeModule,
    TasksModule,
    SummaryModule,
    AuthModule,
    SystemSettingsModule,
    GoalsModule,
    NotificationsModule,
    AgentRunsModule,
    HealthModule,
    AssistantModule,
    CatalogModule,
    FxModule,
    MarketModule,
    CollectionModule,
    StoreModule,
    StudyModule,
  ],
})
export class AppModule {}
