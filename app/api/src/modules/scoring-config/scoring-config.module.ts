import { Module } from '@nestjs/common';
import { ScoringConfigController } from './scoring-config.controller.js';
import { ScoringConfigService } from './scoring-config.service.js';

@Module({
  controllers: [ScoringConfigController],
  providers: [ScoringConfigService],
  exports: [ScoringConfigService],
})
export class ScoringConfigModule {}
