import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ApplicationsModule } from './modules/applications/applications.module.js';
import { ApplicationEmailModule } from './modules/application-email/application-email.module.js';
import { ApprovalsModule } from './modules/approvals/approvals.module.js';
import { AssistantModule } from './modules/assistant/assistant.module.js';
import { AssessmentsModule } from './modules/assessments/assessments.module.js';
import { AuditModule } from './core/audit/audit.module.js';
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js';
import { AuthModule } from './core/auth/auth.module.js';
import { CommunicationsModule } from './modules/communications/communications.module.js';
import { CompaniesModule } from './modules/companies/companies.module.js';
import { CompanyEnrichmentModule } from './modules/company-enrichment/company-enrichment.module.js';
import { OfferResearchModule } from './modules/offer-research/offer-research.module.js';
import { CompanySearchesModule } from './modules/company-searches/company-searches.module.js';
import { CompanyTargetsModule } from './modules/company-targets/company-targets.module.js';
import { DraftsModule } from './modules/drafts/drafts.module.js';
import { EvidenceModule } from './modules/evidence/evidence.module.js';
import { FollowUpsModule } from './modules/follow-ups/follow-ups.module.js';
import { HealthModule } from './core/health/health.module.js';
import { HiringSignalsModule } from './modules/hiring-signals/hiring-signals.module.js';
import { MailAuthModule } from './modules/mail-auth/mail-auth.module.js';
import { OpportunitiesModule } from './modules/opportunities/opportunities.module.js';
import { PrismaModule } from './core/prisma/prisma.module.js';
import { ProfileModule } from './modules/profile/profile.module.js';
import { ScoringConfigModule } from './modules/scoring-config/scoring-config.module.js';
import { SearchDefinitionsModule } from './modules/search-definitions/search-definitions.module.js';
import { SourcesModule } from './modules/sources/sources.module.js';
import { SummaryModule } from './modules/summary/summary.module.js';
import { SystemSettingsModule } from './core/system-settings/system-settings.module.js';
import { GoalsModule } from './modules/goals/goals.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { DoNotContactModule } from './modules/do-not-contact/do-not-contact.module.js';
import { InterviewsModule } from './modules/interviews/interviews.module.js';
import { AgentRunsModule } from './modules/agent-runs/agent-runs.module.js';
import { TasksModule } from './core/tasks/tasks.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuditModule,
    KnowledgeModule,
    TasksModule,
    SummaryModule,
    AuthModule,
    ProfileModule,
    SourcesModule,
    SearchDefinitionsModule,
    CompaniesModule,
    OpportunitiesModule,
    CompanyTargetsModule,
    CompanySearchesModule,
    CompanyEnrichmentModule,
    OfferResearchModule,
    EvidenceModule,
    HiringSignalsModule,
    ScoringConfigModule,
    SystemSettingsModule,
    GoalsModule,
    NotificationsModule,
    DoNotContactModule,
    InterviewsModule,
    AgentRunsModule,
    AssessmentsModule,
    DraftsModule,
    ApprovalsModule,
    CommunicationsModule,
    MailAuthModule,
    ApplicationsModule,
    ApplicationEmailModule,
    FollowUpsModule,
    HealthModule,
    AssistantModule,
  ],
})
export class AppModule {}
