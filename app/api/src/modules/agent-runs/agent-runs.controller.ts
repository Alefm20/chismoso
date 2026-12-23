import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProposalsService } from '../assistant/proposals/proposals.service.js';
import { AgentRunsService } from './agent-runs.service.js';
import { ProvisionalOwner } from '../../core/auth/decorators.js';

const decideSchema = z.object({ status: z.enum(['ACCEPTED', 'DISMISSED']) });

@ApiTags('agent-runs')
@ProvisionalOwner()
@Controller('agent-runs')
export class AgentRunsController {
  constructor(
    private readonly runs: AgentRunsService,
    private readonly proposals: ProposalsService,
  ) {}

  @Get()
  @ApiQuery({ name: 'goalId', required: false })
  async list(@Query('goalId') goalId?: string) {
    return this.runs.list(goalId || undefined);
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return this.runs.get(id);
  }

  @Post(':id/suggestions/:index')
  @ApiBody({ schema: zodBodySchema(decideSchema) })
  async decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Body(new ZodValidationPipe(decideSchema)) body: z.infer<typeof decideSchema>,
    @Req() req: Request,
  ) {
    return this.runs.decideSuggestion(id, index, body.status, req.client ?? 'web', this.proposals);
  }
}
