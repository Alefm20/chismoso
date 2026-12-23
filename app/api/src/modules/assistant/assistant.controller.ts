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
import { ProvisionalOwner } from '../../core/auth/decorators.js';

// Cada cuánto se manda un comentario SSE para mantener viva la conexión.
const SSE_HEARTBEAT_MS = 30_000;

@ApiTags('assistant')
@ProvisionalOwner()
@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly attachments: AttachmentsService,
  ) {}

  // Archivo que la persona adjunta antes de enviar el mensaje. Solo la web.
  @Post('sessions/:id/attachments')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 }, defParamCharset: 'utf8' }))
  attach(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    if (!file) throw new BadRequestException('file is required');
    return this.attachments.add(id, file.originalname, file.buffer, 'web');
  }

  @Get('status')
  status(@Req() req: Request) {
    this.assistant.assertWeb(req.client);
    return this.assistant.status();
  }

  // Ámbitos y modelos disponibles (la web resuelve página → ámbito con esto).
  @Get('scopes')
  scopes(@Req() req: Request) {
    this.assistant.assertWeb(req.client);
    return this.assistant.scopes();
  }

  // Tarjetas del chat vacío: según la actividad en `all` y `summary`; en el
  // resto, las fijas de su system-prompt.md.
  @Get('suggestions')
  @ZodApiQuery(assistantSuggestionsQuerySchema)
  suggestions(
    @Query(new ZodValidationPipe(assistantSuggestionsQuerySchema)) query: AssistantSuggestionsQuery,
    @Req() req: Request,
  ) {
    this.assistant.assertWeb(req.client);
    return this.assistant.suggestions(query.scope);
  }

  @Post('sessions')
  @ApiBody({ schema: zodBodySchema(createAssistantSessionSchema) })
  create(
    @Body(new ZodValidationPipe(createAssistantSessionSchema)) body: CreateAssistantSessionInput,
    @Req() req: Request,
  ) {
    this.assistant.assertWeb(req.client);
    return this.assistant.createSession(body, 'web');
  }

  @Get('sessions')
  list(@Req() req: Request) {
    this.assistant.assertWeb(req.client);
    return this.assistant.listSessions();
  }

  @Get('sessions/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    return this.assistant.getSession(id);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    await this.assistant.deleteSession(id, 'web');
  }

  @Delete('sessions/:id/run')
  @HttpCode(204)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    this.assistant.assertWeb(req.client);
    this.assistant.cancel(id);
  }

  // Respuesta SSE (text/event-stream). Los errores previos al arranque
  // (403/404/409/503) salen como JSON normal; después, como evento `error`.
  @Post('sessions/:id/messages')
  @ApiBody({ schema: zodBodySchema(sendAssistantMessageSchema) })
  @ApiProduces('text/event-stream')
  async send(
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
    const run = await this.assistant.start(id, body.content, 'web', emit, body.model, body.attachmentIds);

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
    // Cierre del cliente -> se mata el subproceso.
    res.on('close', () => {
      clearInterval(heartbeat);
      if (!finished) run.cancel();
    });
    await run.done;
    clearInterval(heartbeat);
    finished = true;
    res.end();
  }
}
