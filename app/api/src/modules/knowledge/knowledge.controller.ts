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
import { ProvisionalOwner } from '../../core/auth/decorators.js';

// Curar y reconstruir es cosa de la persona desde el dashboard (RULE-016):
// el plugin (el agente) solo lee y propone.
function assertWeb(client: ClientName | undefined) {
  if (client !== 'web') throw new ForbiddenException('solo la persona, desde el dashboard, cura el cerebro');
}

@ApiTags('knowledge')
@ProvisionalOwner()
@Controller('knowledge')
export class KnowledgeController {
  constructor(
    private readonly query: KnowledgeQueryService,
    private readonly knowledge: KnowledgeService,
    private readonly projector: KnowledgeProjector,
    private readonly contextBuilder: ContextBuilder,
    private readonly ledger: KnowledgeLedger,
  ) {}

  @Get('overview')
  overview() {
    return this.query.overview();
  }

  /** Memoria compacta para el agente (knowledge_context); `focus` añade lo relacionado. */
  @Get('context')
  context(@Query(new ZodValidationPipe(contextQuerySchema)) q: ContextQuery) {
    return this.contextBuilder.build({ focus: q.focus });
  }

  /** propose_knowledge: solo el agente (plugin); todo queda PENDING (RULE-016). */
  @Post('proposals')
  @ApiBody({ schema: zodBodySchema(proposeKnowledgeSchema) })
  async propose(@Body(new ZodValidationPipe(proposeKnowledgeSchema)) body: ProposeKnowledgeInput, @Req() req: Request) {
    if (req.client !== 'plugin') throw new ForbiddenException('solo el agente propone conocimiento');
    const results = await this.knowledge.propose(body, { kind: 'AGENT', id: 'assistant' });
    for (const r of results) {
      await this.ledger.record(
        'KNOWLEDGE_PROPOSED',
        { entityType: 'KnowledgeNode', entityId: r.id, action: r.known ? 'known' : 'proposed' },
        `proposal:${r.id}:${Date.now()}`,
      );
    }
    return { items: results };
  }

  @Get('nodes')
  list(@Query(new ZodValidationPipe(listNodesQuerySchema)) q: ListNodesQuery) {
    return this.query.list(q);
  }

  @Get('nodes/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.query.detail(id);
  }

  @Get('nodes/:id/neighbors')
  neighbors(@Param('id', ParseUUIDPipe) id: string, @Query(new ZodValidationPipe(neighborsQuerySchema)) q: NeighborsQuery) {
    return this.query.neighbors(id, q);
  }

  @Patch('nodes/:id')
  @ApiBody({ schema: zodBodySchema(curateNodeSchema) })
  curate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(curateNodeSchema)) body: CurateNodeInput,
    @Req() req: Request,
  ) {
    assertWeb(req.client);
    const input =
      body.decision === 'CORRECT'
        ? { decision: 'CORRECT' as const, label: body.label, value: body.value as Prisma.InputJsonValue | undefined }
        : body;
    return this.knowledge.curate(id, input, { kind: 'PERSON', id: req.client });
  }

  /** Reconstruye el cerebro desde lo que Chismoso ya sabe (idempotente). */
  @Post('project')
  project(@Req() req: Request) {
    assertWeb(req.client);
    return this.projector.projectAll();
  }

  @Get('export')
  @Header('Content-Disposition', 'attachment; filename="findwork-brain.json"')
  export() {
    return this.query.export();
  }
}
