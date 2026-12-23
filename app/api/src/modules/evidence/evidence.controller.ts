import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { EvidenceService } from './evidence.service.js';
import {
  createEvidenceSchema,
  listEvidenceQuerySchema,
  type CreateEvidenceInput,
  type ListEvidenceQuery,
} from './evidence.schemas.js';

@ApiTags('evidence')
@Controller('evidence')
export class EvidenceController {
  constructor(private readonly evidence: EvidenceService) {}

  @Get()
  async list(@Query(new ZodValidationPipe(listEvidenceQuerySchema)) query: ListEvidenceQuery) {
    return this.evidence.list(query);
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createEvidenceSchema) })
  async create(
    @Body(new ZodValidationPipe(createEvidenceSchema)) body: CreateEvidenceInput,
    @Req() req: Request,
  ) {
    return this.evidence.create(body, req.client ?? 'web');
  }
}
