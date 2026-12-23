import { Module } from '@nestjs/common';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { DailyStatsService } from './daily-stats.service.js';
import { DailyStatsWorker } from './daily-stats.worker.js';
import { ReportsService } from './reports.service.js';
import { StudyController } from './study.controller.js';
import { StudyQueries } from './study-queries.service.js';

// API: consultas e informes.
@Module({
  controllers: [StudyController],
  providers: [StudyQueries, ReportsService],
  exports: [StudyQueries, ReportsService],
})
export class StudyModule {}

// Trabajador: el cálculo de cada madrugada.
@Module({
  imports: [SystemSettingsModule],
  providers: [DailyStatsService, DailyStatsWorker],
})
export class StudyWorkerModule {}
