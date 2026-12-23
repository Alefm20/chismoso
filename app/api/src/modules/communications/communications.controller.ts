import { Body, Controller, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiAcceptedResponse, ApiBody, ApiCreatedResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { CommunicationsService } from './communications.service.js';
import { overviewQuerySchema, recordEventSchema, type OverviewQuery, type RecordEventInput } from './communications.schemas.js';

@ApiTags('communications')
@Controller('communications')
export class CommunicationsController {
  constructor(private readonly communications: CommunicationsService) {}

  @Post('send/:draftId')
  @ApiCreatedResponse({ description: 'Sent: the SENT CommunicationEvent' })
  @ApiAcceptedResponse({ description: 'Queued: { status: "QUEUED", queueId, queuedUntil, reason }' })
  async send(
    @Param('draftId') draftId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // 201 con el evento SENT; 202 con `queuedUntil` si quedó en cola (límite o reintento).
    return this.communications.send(draftId, req.client ?? 'web', res);
  }

  // Solo lectura (list_communications): correos con su estado de envío real. Va antes de ':draftId'.
  @Get('overview')
  async overview(@Query(new ZodValidationPipe(overviewQuerySchema)) query: OverviewQuery) {
    return this.communications.overview(query);
  }

  @Get(':draftId/events')
  async listEvents(@Param('draftId') draftId: string) {
    return this.communications.listEvents(draftId);
  }

  @Post(':draftId/events')
  @ApiBody({ schema: zodBodySchema(recordEventSchema) })
  async recordEvent(
    @Param('draftId') draftId: string,
    @Body(new ZodValidationPipe(recordEventSchema)) body: RecordEventInput,
  ) {
    return this.communications.recordEvent(draftId, body.type, body.detail);
  }
}
