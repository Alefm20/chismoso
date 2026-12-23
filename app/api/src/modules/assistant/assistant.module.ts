import { Module } from '@nestjs/common';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { SummaryModule } from '../summary/summary.module.js';
import { AssistantController } from './assistant.controller.js';
import { AttachmentsService } from './attachments/attachments.service.js';
import { AssistantService } from './assistant.service.js';
import { ProposalsController } from './proposals/proposals.controller.js';
import { ProposalsService } from './proposals/proposals.service.js';
import { AgentIdentity } from './runtime/agent-identity.js';
import { CLAUDE_SPAWNER, nodeClaudeSpawner } from './runtime/claude-spawner.js';

@Module({
  imports: [SystemSettingsModule, SummaryModule],
  controllers: [AssistantController, ProposalsController],
  providers: [AssistantService, AgentIdentity, AttachmentsService, ProposalsService, { provide: CLAUDE_SPAWNER, useValue: nodeClaudeSpawner }],
  exports: [ProposalsService],
})
export class AssistantModule {}
