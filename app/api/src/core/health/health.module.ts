import { Module } from '@nestjs/common';
import { CollectionWatchWorker } from './collection-watch.worker.js';
import { HealthDetailsController } from './health-details.controller.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

@Module({ controllers: [HealthController, HealthDetailsController], providers: [HealthService] })
export class HealthModule {}

// Solo el proceso worker programa la vigilancia (el API no corre crons).
@Module({ providers: [CollectionWatchWorker] })
export class HealthWorkerModule {}
