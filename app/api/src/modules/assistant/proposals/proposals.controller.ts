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
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import { conversationFor } from '../conversation.js';
import { ProposalsService } from './proposals.service.js';
import { SkipAuditTx } from '../../../core/audit/audit.interceptor.js';
import { RequirePermission } from '../../../core/auth/decorators.js';
import { viewerOf } from '../../../core/context/identity.js';
import { Ctx, type RequestCtx } from '../../../core/context/request-context.js';

// El agente (clave del plugin) propone; desde la web confirma quien tiene ia.aprobar
// y rechaza también quien la pidió. La ejecución real solo ocurre en `confirm`, que puede tardar:
// el servicio audita cada paso por su cuenta (SkipAuditTx).
@ApiTags('assistant')
@Controller('assistant/proposals')
export class ProposalsController {
  constructor(
    private readonly proposals: ProposalsService,
    private readonly db: TenantDb,
  ) {}

  @Post()
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(createProposalSchema) })
  async create(@Ctx() ctx: RequestCtx, @Body(new ZodValidationPipe(createProposalSchema)) body: CreateProposalInput, @Req() req: Request) {
    const { sessionId } = await conversationFor(this.db, ctx, body.sessionId);
    return this.proposals.create(viewerOf(ctx), { ...body, sessionId }, req.client ?? 'web');
  }

  @Get()
  @RequirePermission('ia.usar')
  list(@Ctx() ctx: RequestCtx, @Query(new ZodValidationPipe(listProposalsQuerySchema)) query: ListProposalsQuery) {
    return this.proposals.list(viewerOf(ctx), query.status);
  }

  @Get(':id')
  @RequirePermission('ia.usar')
  get(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.proposals.get(viewerOf(ctx), id);
  }

  @Post(':id/confirm')
  @RequirePermission('ia.aprobar')
  @SkipAuditTx()
  @HttpCode(200)
  confirm(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.proposals.confirm(viewerOf(ctx), id, req.client ?? 'web');
  }

  @Post(':id/reject')
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @HttpCode(200)
  reject(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.proposals.reject(viewerOf(ctx), id, req.client ?? 'web');
  }
}
