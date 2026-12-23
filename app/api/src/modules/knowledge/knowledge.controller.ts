import { Body, Controller, ForbiddenException, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { visibleInChatOf } from './chat-visibility.js';
import { ContextBuilder } from './context-builder.js';
import { KnowledgeQueryService } from './knowledge-query.service.js';
import { KnowledgeLedger } from './knowledge.ledger.js';
import { KnowledgeProjector } from './knowledge.projector.js';
import {
  contextQuerySchema,
  curateNodeSchema,
  listNodesQuerySchema,
  neighborsQuerySchema,
  proposeKnowledgeSchema,
  type ContextQuery,
  type CurateNodeInput,
  type ProposeKnowledgeInput,
  type ListNodesQuery,
  type NeighborsQuery,
} from './knowledge.schemas.js';
import { KnowledgeService } from './knowledge.service.js';
import { SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { conversationFor } from '../assistant/conversation.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { RequirePermission, WebOnly } from '../../core/auth/decorators.js';
import { viewerOf } from '../../core/context/identity.js';
import { Ctx, tenantOf, type RequestCtx } from '../../core/context/request-context.js';

// Curar y reconstruir es cosa de la persona desde el dashboard (RULE-016):
// el plugin (el agente) solo lee y propone.
function assertWeb(client: ClientName | undefined) {
  if (client !== 'web') throw new ForbiddenException('solo la persona, desde el dashboard, cura el cerebro');
}

// La pantalla del cerebro lo enseña todo; al chat no llega lo que propuso el asistente
// de otra persona y nadie ha confirmado.
const inChat = (ctx: RequestCtx) => (ctx.client === 'plugin' ? visibleInChatOf(ctx.userId) : undefined);

@ApiTags('knowledge')
@Controller('knowledge')
export class KnowledgeController {
  constructor(
    private readonly query: KnowledgeQueryService,
    private readonly knowledge: KnowledgeService,
    private readonly projector: KnowledgeProjector,
    private readonly contextBuilder: ContextBuilder,
    private readonly ledger: KnowledgeLedger,
    private readonly audit: AuditService,
    private readonly db: TenantDb,
  ) {}

  @Get('overview')
  @WebOnly()
  @RequirePermission('cerebro.ver')
  overview(@Ctx() ctx: RequestCtx) {
    return this.query.overview(tenantOf(ctx));
  }

  /** Memoria compacta para el agente (knowledge_context); `focus` añade lo relacionado. */
  @Get('context')
  @RequirePermission('cerebro.ver')
  context(@Ctx() ctx: RequestCtx, @Query(new ZodValidationPipe(contextQuerySchema)) q: ContextQuery) {
    return this.contextBuilder.build(viewerOf(ctx), { focus: q.focus });
  }

  /** propose_knowledge: solo el agente (plugin); todo queda PENDING (RULE-016). */
  @Post('proposals')
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(proposeKnowledgeSchema) })
  async propose(@Ctx() ctx: RequestCtx, @Body(new ZodValidationPipe(proposeKnowledgeSchema)) body: ProposeKnowledgeInput, @Req() req: Request) {
    if (req.client !== 'plugin') throw new ForbiddenException('solo el agente propone conocimiento');
    await conversationFor(this.db, ctx);
    const who = { tenantId: tenantOf(ctx), userId: ctx.userId };
    const results = await this.knowledge.propose(body, { kind: 'AGENT', id: 'assistant', ...who });
    for (const r of results) {
      await this.ledger.record(
        who,
        'KNOWLEDGE_PROPOSED',
        { entityType: 'KnowledgeNode', entityId: r.id, action: r.known ? 'known' : 'proposed' },
        `proposal:${r.id}:${Date.now()}`,
      );
    }
    return { items: results };
  }

  @Get('nodes')
  @RequirePermission('cerebro.ver')
  list(@Ctx() ctx: RequestCtx, @Query(new ZodValidationPipe(listNodesQuerySchema)) q: ListNodesQuery) {
    return this.query.list(tenantOf(ctx), q, inChat(ctx));
  }

  @Get('nodes/:id')
  @WebOnly()
  @RequirePermission('cerebro.ver')
  detail(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.query.detail(tenantOf(ctx), id);
  }

  @Get('nodes/:id/neighbors')
  @RequirePermission('cerebro.ver')
  neighbors(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodValidationPipe(neighborsQuerySchema)) q: NeighborsQuery) {
    return this.query.neighbors(tenantOf(ctx), id, q, inChat(ctx));
  }

  @Patch('nodes/:id')
  @WebOnly()
  @RequirePermission('cerebro.editar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(curateNodeSchema) })
  curate(
    @Ctx() ctx: RequestCtx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(curateNodeSchema)) body: CurateNodeInput,
    @Req() req: Request,
  ) {
    assertWeb(req.client);
    const input =
      body.decision === 'CORRECT'
        ? { decision: 'CORRECT' as const, label: body.label, value: body.value as Prisma.InputJsonValue | undefined }
        : body;
    return this.knowledge.curate(id, input, { kind: 'PERSON', tenantId: tenantOf(ctx), userId: ctx.userId });
  }

  /** Reconstruye el cerebro desde lo que Chismoso ya sabe (idempotente). */
  @Post('project')
  @WebOnly()
  @RequirePermission('cerebro.editar')
  @SkipAuditTx()
  async project(@Ctx() ctx: RequestCtx, @Req() req: Request) {
    assertWeb(req.client);
    const tenantId = tenantOf(ctx);
    const result = await this.projector.projectAll(tenantId);
    await this.audit.record({
      tenantId, userId: ctx.userId, actorType: 'PERSON', actorId: ctx.userId,
      action: 'knowledge.projected', entityType: 'KnowledgeNode', entityId: 'all', after: { ...result },
    });
    return result;
  }

  @Get('export')
  @WebOnly()
  @RequirePermission('cerebro.ver')
  @Header('Content-Disposition', 'attachment; filename="chismoso-brain.json"')
  export(@Ctx() ctx: RequestCtx) {
    return this.query.export(tenantOf(ctx));
  }
}
