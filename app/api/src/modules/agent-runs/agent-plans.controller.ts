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
import { ProvisionalOwner } from '../../core/auth/decorators.js';

const SSE_HEARTBEAT_MS = 15_000;
export const MAX_SSE_CONNECTIONS = 20;
let openStreams = 0;

// El plugin (o la web) propone; SOLO la persona, desde la web, aprueba,
// rechaza o cancela. La clave del plugin nunca decide un plan.
@ApiTags('agent-plans')
@ProvisionalOwner()
@Controller('agent-plans')
export class AgentPlansController {
  constructor(
    private readonly plans: AgentPlansService,
    private readonly read: AgentPlansReadService,
    private readonly stream: PlanStreamService,
  ) {}

  private assertWeb(req: Request) {
    if (req.client !== 'web') throw new ForbiddenException('solo la persona, desde el dashboard, puede decidir sobre un plan');
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createAgentPlanSchema) })
  async create(@Body(new ZodValidationPipe(createAgentPlanSchema)) body: CreateAgentPlanBody, @Req() req: Request) {
    const { scope, sessionId } = await this.read.scopeFor(body.sessionId);
    return planView(await this.plans.createProposed({ ...body, scope, sessionId }, req.client === 'web' ? 'PERSON' : 'AGENT'));
  }

  @Get()
  @ZodApiQuery(listAgentPlansQuerySchema)
  list(@Query(new ZodValidationPipe(listAgentPlansQuerySchema)) query: ListAgentPlansQuery) {
    return this.read.list(query);
  }

  @Get('activity')
  activity(@Req() _req?: Request) {
    return this.read.activity();
  }

  // Todos los planes. SSE: `event: <type>` + `data: {planId, stepOrder?, type, status, at}`.
  @Get('events')
  @ApiProduces('text/event-stream')
  allEvents(@Req() req: Request, @Res() res: Response) {
    this.assertWeb(req);
    this.sse(undefined, res);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.read.get(id);
  }

  @Get(':id/events')
  @ApiProduces('text/event-stream')
  async planEvents(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    this.assertWeb(req);
    await this.read.get(id); // 404 antes de abrir el SSE
    this.sse(id, res);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiBody({ schema: zodBodySchema(approveAgentPlanSchema) })
  async approve(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(approveAgentPlanSchema)) body: ApproveAgentPlanBody, @Req() req: Request) {
    this.assertWeb(req);
    return planView(await this.plans.approve(id, body.hash, req.client));
  }

  @Post(':id/reject')
  @HttpCode(200)
  async reject(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assertWeb(req);
    return planView(await this.plans.reject(id, req.client));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assertWeb(req);
    return planView(await this.plans.cancel(id, req.client));
  }

  private sse(planId: string | undefined, res: Response) {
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
    const sub = this.stream.stream(planId).subscribe({
      next: (e) => {
        if (!res.writableEnded) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      },
      complete: () => {
        clearInterval(heartbeat);
        release();
        if (!res.writableEnded) res.end();
      },
    });
    res.on('close', () => {
      clearInterval(heartbeat);
      release();
      sub.unsubscribe();
    });
  }
}
