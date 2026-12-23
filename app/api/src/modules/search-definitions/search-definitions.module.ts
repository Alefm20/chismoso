import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { Module } from '@nestjs/common';
import { TasksModule } from '../../core/tasks/tasks.module.js';
import {
  DiscoveryRunsController,
  SearchDefinitionsController,
} from './search-definitions.controller.js';
import { SearchDefinitionsService } from './search-definitions.service.js';

@Module({
  imports: [SystemSettingsModule, TasksModule],
  controllers: [SearchDefinitionsController, DiscoveryRunsController],
  providers: [SearchDefinitionsService],
  exports: [SearchDefinitionsService],
})
export class SearchDefinitionsModule {}
