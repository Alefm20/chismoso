import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { Module } from '@nestjs/common';
import { SearchDefinitionsModule } from '../search-definitions/search-definitions.module.js';
import { AgentSearchesController, CompanySearchesController } from './company-searches.controller.js';
import { CompanySearchesService } from './company-searches.service.js';

@Module({
  imports: [SystemSettingsModule, SearchDefinitionsModule],
  controllers: [CompanySearchesController, AgentSearchesController],
  providers: [CompanySearchesService],
  exports: [CompanySearchesService],
})
export class CompanySearchesModule {}
