import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { GoalsService } from './goals.service.js';
import { createGoalSchema, type CreateGoalInput } from './goals.schemas.js';
import { ProvisionalOwner } from '../../core/auth/decorators.js';

@ApiTags('goals')
@ProvisionalOwner()
@Controller('goals')
export class GoalsController {
  constructor(private readonly goals: GoalsService) {}

  @Get()
  async list() {
    return this.goals.list();
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return this.goals.get(id);
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createGoalSchema) })
  async create(
    @Body(new ZodValidationPipe(createGoalSchema)) body: CreateGoalInput,
    @Req() req: Request,
  ) {
    return this.goals.create(body, req.client ?? 'web');
  }

  @Post(':id/pause')
  async pause(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.goals.transition(id, 'pause', req.client ?? 'web');
  }

  @Post(':id/resume')
  async resume(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.goals.transition(id, 'resume', req.client ?? 'web');
  }

  @Post(':id/stop')
  async stop(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.goals.transition(id, 'stop', req.client ?? 'web');
  }
}
