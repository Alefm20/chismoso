import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe.js';
import {
  createProposalSchema,
  listProposalsQuerySchema,
  type CreateProposalInput,
  type ListProposalsQuery,
} from './proposals.schemas.js';
import { ProposalsService } from './proposals.service.js';
import { ProvisionalOwner } from '../../../core/auth/decorators.js';

// El agente (clave del plugin) propone; la persona (clave web) confirma o
// rechaza. La ejecución real solo ocurre en `confirm`.
@ApiTags('assistant')
@ProvisionalOwner()
@Controller('assistant/proposals')
export class ProposalsController {
  constructor(private readonly proposals: ProposalsService) {}

  @Post()
  @ApiBody({ schema: zodBodySchema(createProposalSchema) })
  create(@Body(new ZodValidationPipe(createProposalSchema)) body: CreateProposalInput, @Req() req: Request) {
    return this.proposals.create(body, req.client ?? 'web');
  }

  @Get()
  list(@Query(new ZodValidationPipe(listProposalsQuerySchema)) query: ListProposalsQuery) {
    return this.proposals.list(query.status);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.proposals.get(id);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  confirm(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.proposals.confirm(id, req.client ?? 'web');
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.proposals.reject(id, req.client ?? 'web');
  }
}
