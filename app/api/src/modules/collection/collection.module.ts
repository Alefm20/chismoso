import { Module } from '@nestjs/common';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { MarketModule } from '../market/market.module.js';
import { ChannelsService } from './channels.service.js';
import { CollectionChannelsController, RunsController } from './collection.controller.js';
import { BrowserStatusController } from './engine/browser/browser-status.controller.js';
import { PersistItems } from './persist-items.js';
import { RecipeProcess, RecipeReader } from './recipe-process.js';
import { RunWorker } from './run.worker.js';
import { RunsService } from './runs.service.js';
import { CollectionSchedulerService } from './scheduler.service.js';
import { StrategiesService } from './strategies.service.js';

// API: canales y ejecuciones. No lee ninguna web: solo deja pedida la lectura.
@Module({
  imports: [MarketModule, SystemSettingsModule],
  controllers: [CollectionChannelsController, RunsController, BrowserStatusController],
  providers: [ChannelsService, RunsService, StrategiesService, PersistItems],
  exports: [ChannelsService, RunsService, StrategiesService],
})
export class CollectionModule {}

// Trabajador: el único proceso que lee webs, cada una en un proceso hijo.
@Module({
  imports: [MarketModule, SystemSettingsModule],
  providers: [
    { provide: RecipeReader, useFactory: () => new RecipeProcess() },
    RunsService, StrategiesService, PersistItems, CollectionSchedulerService, RunWorker,
  ],
})
export class CollectionWorkerModule {}
