import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProposalsService } from '../assistant/proposals/proposals.service.js';
import { AgentRunsService } from './agent-runs.service.js';
import { SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { RequirePermission } from '../../core/auth/decorators.js';
import { viewerOf } from '../../core/context/identity.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';

const decideSchema = z.object({ status: z.enum(['ACCEPTED', 'DISMISSED']) });

@ApiTags('agent-runs')
@Controller('agent-runs')
export class AgentRunsController {
  constructor(
    private readonly runs: AgentRunsService,
    private readonly proposals: ProposalsService,
  ) {}

  @Get()
  @RequirePermission('ia.usar')
  @ApiQuery({ name: 'goalId', required: false })
  async list(@Ctx() ctx: RequestCtx, @Query('goalId') goalId?: string) {
    return this.runs.list(viewerOf(ctx), goalId || undefined);
  }

  @Get(':id')
  @RequirePermission('ia.usar')
  async get(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.runs.get(viewerOf(ctx), id);
  }

  @Post(':id/suggestions/:index')
  @RequirePermission('ia.aprobar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(decideSchema) })
  async decide(
    @Ctx() ctx: RequestCtx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Body(new ZodValidationPipe(decideSchema)) body: z.infer<typeof decideSchema>,
    @Req() req: Request,
  ) {
    return this.runs.decideSuggestion(viewerOf(ctx), id, index, body.status, req.client ?? 'web', this.proposals);
  }
}
