import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { GoalsService } from './goals.service.js';
import { createGoalSchema, type CreateGoalInput } from './goals.schemas.js';
import { SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { RequirePermission } from '../../core/auth/decorators.js';
import { viewerOf } from '../../core/context/identity.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';

@ApiTags('goals')
@Controller('goals')
export class GoalsController {
  constructor(private readonly goals: GoalsService) {}

  @Get()
  @RequirePermission('ia.usar')
  async list(@Ctx() ctx: RequestCtx) {
    return this.goals.list(viewerOf(ctx));
  }

  @Get(':id')
  @RequirePermission('ia.usar')
  async get(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.goals.get(viewerOf(ctx), id);
  }

  @Post()
  @RequirePermission('ia.configurar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(createGoalSchema) })
  async create(
    @Ctx() ctx: RequestCtx,
    @Body(new ZodValidationPipe(createGoalSchema)) body: CreateGoalInput,
    @Req() req: Request,
  ) {
    return this.goals.create(viewerOf(ctx), body, req.client ?? 'web');
  }

  @Post(':id/pause')
  @RequirePermission('ia.configurar')
  @SkipAuditTx()
  async pause(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.goals.transition(viewerOf(ctx), id, 'pause', req.client ?? 'web');
  }

  @Post(':id/resume')
  @RequirePermission('ia.configurar')
  @SkipAuditTx()
  async resume(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.goals.transition(viewerOf(ctx), id, 'resume', req.client ?? 'web');
  }

  @Post(':id/stop')
  @RequirePermission('ia.configurar')
  @SkipAuditTx()
  async stop(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.goals.transition(viewerOf(ctx), id, 'stop', req.client ?? 'web');
  }
}
