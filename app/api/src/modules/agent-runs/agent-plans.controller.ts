import { Body, Controller, ForbiddenException, Get, ServiceUnavailableException, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBody, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ZodApiQuery, zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { AgentPlansReadService, planView } from './agent-plans-read.service.js';
import {
  approveAgentPlanSchema,
  createAgentPlanSchema,
  listAgentPlansQuerySchema,
  type ApproveAgentPlanBody,
  type CreateAgentPlanBody,
  type ListAgentPlansQuery,
} from './agent-plans.schemas.js';
import { AgentPlansService } from './plans/agent-plans.service.js';
import { PlanStreamService } from './plans/plan-stream.service.js';
import { SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { AccessService } from '../../core/auth/access.service.js';
import { RequirePermission } from '../../core/auth/decorators.js';
import { viewerOf } from '../../core/context/identity.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';

const SSE_HEARTBEAT_MS = 15_000;
export const MAX_SSE_CONNECTIONS = 20;
let openStreams = 0;

// El plugin (o la web) propone; SOLO la persona, desde la web, aprueba,
// rechaza o cancela. La clave del plugin nunca decide un plan. Cada una ve y
// cancela los suyos; quien puede aprobar, los de toda su empresa.
@ApiTags('agent-plans')
@Controller('agent-plans')
export class AgentPlansController {
  constructor(
    private readonly plans: AgentPlansService,
    private readonly read: AgentPlansReadService,
    private readonly stream: PlanStreamService,
    private readonly access: AccessService,
  ) {}

  private assertWeb(req: Request) {
    if (req.client !== 'web') throw new ForbiddenException('solo la persona, desde el dashboard, puede decidir sobre un plan');
  }

  @Post()
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(createAgentPlanSchema) })
  async create(@Ctx() ctx: RequestCtx, @Body(new ZodValidationPipe(createAgentPlanSchema)) body: CreateAgentPlanBody, @Req() req: Request) {
    const viewer = viewerOf(ctx);
    const { scope, sessionId } = await this.read.scopeFor(ctx, body.sessionId);
    return planView(await this.plans.createProposed(viewer, { ...body, scope, sessionId }, req.client === 'web' ? 'PERSON' : 'AGENT'));
  }

  @Get()
  @RequirePermission('ia.usar')
  @ZodApiQuery(listAgentPlansQuerySchema)
  list(@Ctx() ctx: RequestCtx, @Query(new ZodValidationPipe(listAgentPlansQuerySchema)) query: ListAgentPlansQuery) {
    return this.read.list(viewerOf(ctx), query);
  }

  @Get('activity')
  @RequirePermission('ia.usar')
  activity(@Ctx() ctx: RequestCtx) {
    return this.read.activity(viewerOf(ctx));
  }

  // Todos los planes. SSE: `event: <type>` + `data: {planId, stepOrder?, type, status, at}`.
  @Get('events')
  @RequirePermission('ia.usar')
  @ApiProduces('text/event-stream')
  allEvents(@Ctx() ctx: RequestCtx, @Req() req: Request, @Res() res: Response) {
    this.assertWeb(req);
    this.sse(ctx, undefined, res);
  }

  @Get(':id')
  @RequirePermission('ia.usar')
  get(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.read.get(viewerOf(ctx), id);
  }

  @Get(':id/events')
  @RequirePermission('ia.usar')
  @ApiProduces('text/event-stream')
  async planEvents(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    this.assertWeb(req);
    await this.read.get(viewerOf(ctx), id); // 404 antes de abrir el SSE
    this.sse(ctx, id, res);
  }

  @Post(':id/approve')
  @RequirePermission('ia.aprobar')
  @SkipAuditTx()
  @HttpCode(200)
  @ApiBody({ schema: zodBodySchema(approveAgentPlanSchema) })
  async approve(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(approveAgentPlanSchema)) body: ApproveAgentPlanBody, @Req() req: Request) {
    this.assertWeb(req);
    return planView(await this.plans.approve(viewerOf(ctx), id, body.hash));
  }

  @Post(':id/reject')
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @HttpCode(200)
  async reject(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assertWeb(req);
    return planView(await this.plans.reject(viewerOf(ctx), id));
  }

  @Post(':id/cancel')
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @HttpCode(200)
  async cancel(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assertWeb(req);
    return planView(await this.plans.cancel(viewerOf(ctx), id));
  }

  // Lo que se ve se decide al abrir: si la sesión o los permisos cambian, el canal se
  // cierra y la web vuelve a abrirlo con los de ahora (o recibe 401 o 403).
  private sse(ctx: RequestCtx, planId: string | undefined, res: Response) {
    if (openStreams >= MAX_SSE_CONNECTIONS) throw new ServiceUnavailableException('demasiadas conexiones de streaming abiertas');
    openStreams++;
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        openStreams--;
      }
    };
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, SSE_HEARTBEAT_MS);
    heartbeat.unref();
    const unwatch = this.access.watch(ctx, () => res.end());
    const sub = this.stream.stream(viewerOf(ctx), planId).subscribe({
      next: (e) => {
        if (!res.writableEnded) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      },
      complete: () => {
        clearInterval(heartbeat);
        unwatch();
        release();
        if (!res.writableEnded) res.end();
      },
    });
    res.on('close', () => {
      clearInterval(heartbeat);
      unwatch();
      release();
      sub.unsubscribe();
    });
  }
}
