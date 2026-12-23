import { Body, Controller, ForbiddenException, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import type { Prisma } from '../../generated/prisma/client.js';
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
import { visibleNodes } from './visibility.js';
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
    return this.query.overview(viewerOf(ctx));
  }

  /** Memoria compacta para el agente (knowledge_context); `focus` añade lo relacionado, y `competitorId` y `productId`, lo que se sabe de ellos. */
  @Get('context')
  @RequirePermission('cerebro.ver')
  context(@Ctx() ctx: RequestCtx, @Query(new ZodValidationPipe(contextQuerySchema)) q: ContextQuery) {
    const { focus, ...screen } = q;
    return this.contextBuilder.build(viewerOf(ctx), { focus, screen });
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
    return this.query.list(viewerOf(ctx), q);
  }

  @Get('nodes/:id')
  @WebOnly()
  @RequirePermission('cerebro.ver')
  detail(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.query.detail(viewerOf(ctx), id);
  }

  @Get('nodes/:id/neighbors')
  @RequirePermission('cerebro.ver')
  neighbors(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodValidationPipe(neighborsQuerySchema)) q: NeighborsQuery) {
    return this.query.neighbors(viewerOf(ctx), id, q);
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
    return this.knowledge.curate(id, input, { kind: 'PERSON', tenantId: tenantOf(ctx), userId: ctx.userId }, visibleNodes(viewerOf(ctx)));
  }

  /** Reconstruye el cerebro desde lo que Chismoso ya sabe (idempotente). */
  @Post('project')
  @WebOnly()
  @RequirePermission('cerebro.editar')
  @SkipAuditTx()
  async project(@Ctx() ctx: RequestCtx, @Req() req: Request) {
    assertWeb(req.client);
    const tenantId = tenantOf(ctx);
    const viewer = viewerOf(ctx);
    const before = await this.query.counts(viewer);
    const { obsoleted } = await this.projector.projectAll(tenantId);
    const after = await this.query.counts(viewer);
    // Hay planes y conversaciones de otras personas: los recuentos, solo de lo que ve quien lo pide, y
    // ninguno en la auditoría, que la ve más gente.
    const result = { nodes: after.nodes - before.nodes, edges: after.edges - before.edges, obsoleted: ctx.permissions.has('ia.aprobar') ? obsoleted : 0 };
    await this.audit.record({
      tenantId, userId: ctx.userId, actorType: 'PERSON', actorId: ctx.userId,
      action: 'knowledge.projected', entityType: 'KnowledgeNode', entityId: 'all',
    });
    return result;
  }

  @Get('export')
  @WebOnly()
  @RequirePermission('cerebro.ver')
  @Header('Content-Disposition', 'attachment; filename="chismoso-brain.json"')
  export(@Ctx() ctx: RequestCtx) {
    return this.query.export(viewerOf(ctx));
  }
}
