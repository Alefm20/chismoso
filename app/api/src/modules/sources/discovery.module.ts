import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { Module } from '@nestjs/common';
import { CompaniesModule } from '../companies/companies.module.js';
import { CompanyTargetsModule } from '../company-targets/company-targets.module.js';
import { OpportunitiesModule } from '../opportunities/opportunities.module.js';
import { SearchDefinitionsModule } from '../search-definitions/search-definitions.module.js';
import { DiscoveryWorkerService } from './discovery-worker.service.js';
import { SearchSchedulerService } from './search-scheduler.service.js';

// Solo lo importa WorkerModule (necesita ScheduleModule.forRoot(), que no
// está en AppModule): el HTTP app no debe cargar estos pollers.
@Module({
  imports: [SystemSettingsModule, OpportunitiesModule, SearchDefinitionsModule, CompaniesModule, CompanyTargetsModule],
  providers: [DiscoveryWorkerService, SearchSchedulerService],
})
export class DiscoveryModule {}
