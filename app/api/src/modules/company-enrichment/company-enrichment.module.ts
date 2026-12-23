import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { Module } from '@nestjs/common';
import { AssessmentsModule } from '../assessments/assessments.module.js';
import { TasksModule } from '../../core/tasks/tasks.module.js';
import { CompanyEnrichmentController } from './company-enrichment.controller.js';
import { CompanyEnrichmentService } from './company-enrichment.service.js';
import { EnrichmentWorkerService } from './enrichment-worker.service.js';
import { ClaudeRunner } from '../agent-runs/claude-runner.js';
import { CLAUDE_SPAWNER, nodeClaudeSpawner } from '../assistant/runtime/claude-spawner.js';

@Module({
  imports: [SystemSettingsModule, AssessmentsModule, TasksModule],
  controllers: [CompanyEnrichmentController],
  providers: [CompanyEnrichmentService],
  exports: [CompanyEnrichmentService],
})
export class CompanyEnrichmentModule {}

// Solo lo importa WorkerModule (necesita ScheduleModule.forRoot()). El modo
// AGENT lanza `claude -p` desde aquí (ClaudeRunner), nunca desde la API.
@Module({
  imports: [SystemSettingsModule, AssessmentsModule, TasksModule],
  providers: [CompanyEnrichmentService, EnrichmentWorkerService, ClaudeRunner, { provide: CLAUDE_SPAWNER, useValue: nodeClaudeSpawner }],
})
export class CompanyEnrichmentWorkerModule {}
