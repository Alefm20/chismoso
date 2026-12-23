import { Module } from '@nestjs/common';
import { SearchDefinitionsModule } from '../search-definitions/search-definitions.module.js';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { CLAUDE_SPAWNER, nodeClaudeSpawner } from '../assistant/runtime/claude-spawner.js';
import { AssistantModule } from '../assistant/assistant.module.js';
import { AgentRunsController } from './agent-runs.controller.js';
import { AgentPlansController } from './agent-plans.controller.js';
import { AgentPlansReadService } from './agent-plans-read.service.js';
import { PlanStreamService } from './plans/plan-stream.service.js';
import { AgentRunsService } from './agent-runs.service.js';
import { AgentRunnerWorker } from './agent-runner.worker.js';
import { ClaudeRunner } from './claude-runner.js';
import { AgentPlansService, PLAN_TEMPLATES_DIR } from './plans/agent-plans.service.js';
import { PlanEventsService } from './plans/plan-events.service.js';
import { PlanProcesses } from './plans/plan-processes.js';
import { PlanSignals } from './plans/plan-signals.service.js';
import { PlanOrchestrator } from './orchestrator/plan-orchestrator.service.js';
import { PlanOrchestratorWorker } from './orchestrator/plan-orchestrator.worker.js';
import { SKILLS_DIR } from '../assistant/chat-loader.js';

// API: lectura de ejecuciones y decisión de sugerencias (sin Claude).
@Module({
  imports: [SystemSettingsModule, SearchDefinitionsModule, AssistantModule],
  controllers: [AgentRunsController, AgentPlansController],
  providers: [AgentRunsService, AgentPlansService, AgentPlansReadService, PlanStreamService, PlanEventsService, PlanProcesses, PlanSignals, { provide: PLAN_TEMPLATES_DIR, useValue: SKILLS_DIR }],
  exports: [AgentRunsService, AgentPlansService, PlanEventsService],
})
export class AgentRunsModule {}

// Worker: el ejecutor autónomo con Claude headless.
@Module({
  imports: [SystemSettingsModule, SearchDefinitionsModule],
  providers: [AgentRunsService, AgentRunnerWorker, ClaudeRunner, PlanEventsService, PlanProcesses, PlanSignals, PlanOrchestrator, PlanOrchestratorWorker, { provide: CLAUDE_SPAWNER, useValue: nodeClaudeSpawner }],
})
export class AgentRunsWorkerModule {}
