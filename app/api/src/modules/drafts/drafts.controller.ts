import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { DraftsService } from './drafts.service.js';
import { createDraftSchema, reviseDraftSchema, type CreateDraftInput, type ReviseDraftInput } from './drafts.schemas.js';

@ApiTags('drafts')
@Controller('drafts')
export class DraftsController {
  constructor(private readonly drafts: DraftsService) {}

  @Get()
  async list(
    @Query('targetType') targetType?: 'JOB_OPPORTUNITY' | 'COMPANY_TARGET',
    @Query('targetId') targetId?: string,
  ) {
    return this.drafts.list(targetType, targetId);
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createDraftSchema) })
  async create(
    @Body(new ZodValidationPipe(createDraftSchema)) body: CreateDraftInput,
    @Req() req: Request,
  ) {
    return this.drafts.create(body, req.client ?? 'web');
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.drafts.get(id);
  }

  @Patch(':id/revise')
  @ApiBody({ schema: zodBodySchema(reviseDraftSchema) })
  async revise(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviseDraftSchema)) body: ReviseDraftInput,
    @Req() req: Request,
  ) {
    return this.drafts.revise(id, body, req.client ?? 'web');
  }
}
