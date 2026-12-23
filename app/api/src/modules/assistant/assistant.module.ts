import { Module } from '@nestjs/common';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { CompanyTargetsModule } from '../company-targets/company-targets.module.js';
import { CompanyEnrichmentModule } from '../company-enrichment/company-enrichment.module.js';
import { SearchDefinitionsModule } from '../search-definitions/search-definitions.module.js';
import { CompanySearchesModule } from '../company-searches/company-searches.module.js';
import { CommunicationsModule } from '../communications/communications.module.js';
import { SendGuardModule } from '../communications/send-guard.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { DoNotContactModule } from '../do-not-contact/do-not-contact.module.js';
import { SummaryModule } from '../summary/summary.module.js';
import { AssistantController } from './assistant.controller.js';
import { AttachmentsService } from './attachments/attachments.service.js';
import { AssistantService } from './assistant.service.js';
import { ProposalsController } from './proposals/proposals.controller.js';
import { ProposalsService } from './proposals/proposals.service.js';
import { CLAUDE_SPAWNER, nodeClaudeSpawner } from './runtime/claude-spawner.js';

@Module({
  imports: [CommunicationsModule, SendGuardModule, ProfileModule, SystemSettingsModule, CompanyTargetsModule, CompanyEnrichmentModule, SearchDefinitionsModule, CompanySearchesModule, ApprovalsModule, DoNotContactModule, SummaryModule],
  controllers: [AssistantController, ProposalsController],
  providers: [AssistantService, AttachmentsService, ProposalsService, { provide: CLAUDE_SPAWNER, useValue: nodeClaudeSpawner }],
  exports: [ProposalsService],
})
export class AssistantModule {}
