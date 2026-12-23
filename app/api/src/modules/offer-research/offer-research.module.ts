import { Module } from '@nestjs/common';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { TasksModule } from '../../core/tasks/tasks.module.js';
import { OfferResearchController } from './offer-research.controller.js';
import { OfferResearchService } from './offer-research.service.js';
import { OfferResearchWorkerService } from './offer-research-worker.service.js';

// DEC-106: sin ProfileModule ni nada de CV (lo comprueba el test de aislamiento).
@Module({
  imports: [SystemSettingsModule, TasksModule],
  controllers: [OfferResearchController],
  providers: [OfferResearchService],
  exports: [OfferResearchService],
})
export class OfferResearchModule {}

// Solo lo importa WorkerModule (necesita ScheduleModule.forRoot()).
@Module({
  imports: [SystemSettingsModule, TasksModule],
  providers: [OfferResearchService, OfferResearchWorkerService],
})
export class OfferResearchWorkerModule {}
