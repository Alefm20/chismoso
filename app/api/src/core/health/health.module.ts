import { Module } from '@nestjs/common';
import { HealthDetailsController } from './health-details.controller.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

@Module({ controllers: [HealthController, HealthDetailsController], providers: [HealthService] })
export class HealthModule {}
