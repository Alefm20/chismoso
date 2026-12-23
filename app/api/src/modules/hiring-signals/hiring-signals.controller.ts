import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { HiringSignalsService } from './hiring-signals.service.js';
import {
  createHiringSignalSchema,
  type CreateHiringSignalInput,
} from './hiring-signals.schemas.js';

@ApiTags('hiring-signals')
@Controller()
export class HiringSignalsController {
  constructor(private readonly signals: HiringSignalsService) {}

  @Get('companies/:companyId/signals')
  async listForCompany(@Param('companyId') companyId: string) {
    return this.signals.listForCompany(companyId);
  }

  @Post('hiring-signals')
  @ApiBody({ schema: zodBodySchema(createHiringSignalSchema) })
  async create(
    @Body(new ZodValidationPipe(createHiringSignalSchema)) body: CreateHiringSignalInput,
    @Req() req: Request,
  ) {
    return this.signals.create(body, req.client ?? 'web');
  }
}
