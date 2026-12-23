import { Module } from '@nestjs/common';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { MarketModule } from '../market/market.module.js';
import { PageReaderService } from './authoring/page-reader.service.js';
import { RecipeApprovalService } from './authoring/recipe-approval.service.js';
import { RecipeTestWorker } from './authoring/recipe-test.worker.js';
import { RecipeTestsService } from './authoring/recipe-tests.service.js';
import { RepairService } from './authoring/repair.service.js';
import { SiteGate } from './authoring/site-gate.js';
import { AgentRunsWorkerModule } from '../agent-runs/agent-runs.module.js';
import { ChannelsService } from './channels.service.js';
import { CollectionChannelsController, PagesController, RunsController, StrategiesController } from './collection.controller.js';
import { BrowserStatusController } from './engine/browser/browser-status.controller.js';
import { PersistItems } from './persist-items.js';
import { RecipeProcess, RecipeReader } from './recipe-process.js';
import { RunWorker } from './run.worker.js';
import { RunsService } from './runs.service.js';
import { CollectionSchedulerService } from './scheduler.service.js';
import { StrategiesService } from './strategies.service.js';

// API: canales, recetas y ejecuciones. Las lecturas y las pruebas solo las deja pedidas;
// lo único que lee es una página suelta (POST /pages/read), en un proceso hijo pequeño.
@Module({
  imports: [MarketModule, SystemSettingsModule],
  controllers: [CollectionChannelsController, RunsController, StrategiesController, PagesController, BrowserStatusController],
  providers: [
    { provide: RecipeReader, useFactory: () => new RecipeProcess({ heapMb: 250, cpuSeconds: 30, marginMs: 0, maxOutputBytes: 1024 * 1024 }) },
    ChannelsService, RunsService, StrategiesService, PersistItems, SiteGate, PageReaderService, RecipeTestsService, RecipeApprovalService,
  ],
  exports: [ChannelsService, RunsService, StrategiesService, RecipeTestsService, RecipeApprovalService],
})
export class CollectionModule {}

// Trabajador: el que lee las webs, cada una en un proceso hijo.
@Module({
  imports: [MarketModule, SystemSettingsModule, AgentRunsWorkerModule],
  providers: [
    { provide: RecipeReader, useFactory: () => new RecipeProcess() },
    RecipeTestWorker, RepairService, RunsService, StrategiesService, PersistItems, CollectionSchedulerService, RunWorker,
  ],
})
export class CollectionWorkerModule {}
