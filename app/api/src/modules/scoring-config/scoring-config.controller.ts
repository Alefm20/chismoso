import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ScoringConfigService } from './scoring-config.service.js';
import {
  createScoringConfigSchema,
  type CreateScoringConfigInput,
} from './scoring-config.schemas.js';

@ApiTags('scoring-config')
@Controller('scoring-config')
export class ScoringConfigController {
  constructor(private readonly scoringConfig: ScoringConfigService) {}

  @Get()
  async getActive() {
    return this.scoringConfig.getActive();
  }

  @Get('versions')
  async listVersions() {
    return this.scoringConfig.listVersions();
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createScoringConfigSchema) })
  async createVersion(
    @Body(new ZodValidationPipe(createScoringConfigSchema)) body: CreateScoringConfigInput,
    @Req() req: Request,
  ) {
    return this.scoringConfig.createVersion(body, req.client ?? 'web');
  }
}
