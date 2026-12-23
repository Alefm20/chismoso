import { Module } from '@nestjs/common';
import { HiringSignalsController } from './hiring-signals.controller.js';
import { HiringSignalsService } from './hiring-signals.service.js';

@Module({
  controllers: [HiringSignalsController],
  providers: [HiringSignalsService],
})
export class HiringSignalsModule {}
