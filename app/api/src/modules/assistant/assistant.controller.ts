import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ZodApiQuery, zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import {
  assistantSuggestionsQuerySchema,
  createAssistantSessionSchema,
  type AssistantSuggestionsQuery,
  sendAssistantMessageSchema,
  type CreateAssistantSessionInput,
  type SendAssistantMessageInput,
} from './assistant.schemas.js';
import { AttachmentsService, MAX_ATTACHMENT_BYTES } from './attachments/attachments.service.js';
import { AssistantService, type AssistantStreamEvent } from './assistant.service.js';
import { Audit, SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { AccessService } from '../../core/auth/access.service.js';
import { RequirePermission } from '../../core/auth/decorators.js';
import { viewerOf } from '../../core/context/identity.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';

// Cada cuánto se manda un comentario SSE para mantener viva la conexión.
const SSE_HEARTBEAT_MS = 30_000;

// Las conversaciones y sus archivos son de cada persona: para las demás no existen (404).
// Las escrituras auditan en su servicio (SkipAuditTx): una respuesta dura minutos y no
// puede tener abierta la transacción de auditoría.
@ApiTags('assistant')
@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly attachments: AttachmentsService,
    private readonly db: TenantDb,
    private readonly access: AccessService,
  ) {}

  // Archivo que la persona adjunta antes de enviar el mensaje. Solo la web.
  @Post('sessions/:id/attachments')
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 }, defParamCharset: 'utf8' }))
  attach(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    if (!file) throw new BadRequestException('falta el archivo');
    return this.attachments.add(viewerOf(ctx), id, file.originalname, file.buffer);
  }

  @Get('status')
  @RequirePermission('ia.usar')
  status(@Ctx() ctx: RequestCtx, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    return this.assistant.status(viewerOf(ctx));
  }

  // Ámbitos (con las tools que tiene esta persona) y modelos disponibles (la web resuelve página → ámbito con esto).
  @Get('scopes')
  @RequirePermission('ia.usar')
  scopes(@Ctx() ctx: RequestCtx, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    return this.assistant.scopes(viewerOf(ctx));
  }

  // Tarjetas del chat vacío: según la actividad en `all` y `summary`; en el
  // resto, las fijas de su system-prompt.md.
  @Get('suggestions')
  @RequirePermission('ia.usar')
  @ZodApiQuery(assistantSuggestionsQuerySchema)
  suggestions(
    @Ctx() ctx: RequestCtx,
    @Query(new ZodValidationPipe(assistantSuggestionsQuerySchema)) query: AssistantSuggestionsQuery,
    @Req() req: Request,
  ) {
    this.assistant.assertWeb(req.client);
    return this.assistant.suggestions(viewerOf(ctx), query.scope);
  }

  @Post('sessions')
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(createAssistantSessionSchema) })
  create(
    @Ctx() ctx: RequestCtx,
    @Body(new ZodValidationPipe(createAssistantSessionSchema)) body: CreateAssistantSessionInput,
    @Req() req: Request,
  ) {
    this.assistant.assertWeb(req.client);
    return this.assistant.createSession(viewerOf(ctx), body);
  }

  @Get('sessions')
  @RequirePermission('ia.usar')
  list(@Ctx() ctx: RequestCtx, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    return this.assistant.listSessions(viewerOf(ctx));
  }

  @Get('sessions/:id')
  @RequirePermission('ia.usar')
  get(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    return this.assistant.getSession(viewerOf(ctx), id);
  }

  @Delete('sessions/:id')
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    await this.assistant.deleteSession(viewerOf(ctx), id);
  }

  @Delete('sessions/:id/run')
  @RequirePermission('ia.usar')
  @Audit('assistant.run.cancelled', 'AssistantSession')
  @HttpCode(204)
  cancel(@Ctx() ctx: RequestCtx, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    this.assistant.cancel(viewerOf(ctx), id);
    this.db.describe({ entityId: id });
  }

  // Respuesta SSE (text/event-stream). Los errores previos al arranque
  // (403/404/409/503) salen como JSON normal; después, como evento `error`.
  @Post('sessions/:id/messages')
  @RequirePermission('ia.usar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(sendAssistantMessageSchema) })
  @ApiProduces('text/event-stream')
  async send(
    @Ctx() ctx: RequestCtx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(sendAssistantMessageSchema)) body: SendAssistantMessageInput,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.assistant.assertWeb(req.client);
    let finished = false;
    const emit = (event: AssistantStreamEvent) => {
      if (res.writableEnded) return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    const run = await this.assistant.start(viewerOf(ctx), id, body.content, emit, body.model, body.attachmentIds, body.screen);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    // Latido SSE: un paso de herramienta largo (S5: hasta 15 min) no emite
    // eventos, y el proxy de la web (undici) corta a los 300 s sin datos.
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, SSE_HEARTBEAT_MS);
    heartbeat.unref();
    // Si la persona cierra su sesión o cambian sus permisos, su asistente se detiene.
    const unwatch = this.access.watch(ctx, () => run.cancel('access_lost'));
    // Cierre del cliente -> se mata el subproceso.
    res.on('close', () => {
      clearInterval(heartbeat);
      unwatch();
      if (!finished) run.cancel();
    });
    await run.done;
    clearInterval(heartbeat);
    unwatch();
    finished = true;
    res.end();
  }
}
