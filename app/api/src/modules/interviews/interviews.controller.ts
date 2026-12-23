import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { InterviewsService } from './interviews.service.js';
import { InterviewPrepService } from './interview-prep.service.js';
import { InterviewProposalsService } from './interview-proposals.service.js';
import { InterviewThankYouService } from './interview-thank-you.service.js';
import {
  confirmProposalSchema,
  createInterviewSchema,
  listInterviewsQuerySchema,
  listProposalsQuerySchema,
  thankYouSchema,
  type ConfirmProposalInput,
  type ListProposalsQuery,
  type ThankYouInput,
  updateInterviewSchema,
  type CreateInterviewInput,
  type ListInterviewsQuery,
  type UpdateInterviewInput,
} from './interviews.schemas.js';

// AC9: no hay ruta que responda a la empresa (aceptar/rechazar/reprogramar);
// responder se hace solo con borradores aprobados.
@ApiTags('interviews')
@Controller('interviews')
export class InterviewsController {
  constructor(
    private readonly interviews: InterviewsService,
    private readonly proposals: InterviewProposalsService,
    private readonly prep: InterviewPrepService,
    private readonly thankYou: InterviewThankYouService,
  ) {}

  // B5-S2 · AC6. Declaradas antes de :id para que «proposals» no se lea como id.
  @Get('proposals')
  async listProposals(@Query(new ZodValidationPipe(listProposalsQuerySchema)) query: ListProposalsQuery) {
    return this.proposals.list(query);
  }

  @Post('proposals/:id/confirm')
  @ApiBody({ schema: zodBodySchema(confirmProposalSchema) })
  async confirmProposal(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(confirmProposalSchema)) body: ConfirmProposalInput,
    @Req() req: Request,
  ) {
    return this.proposals.confirm(id, body, req.client ?? 'web');
  }

  @Post('proposals/:id/discard')
  async discardProposal(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.proposals.discard(id, req.client ?? 'web');
  }

  @Get()
  async list(@Query(new ZodValidationPipe(listInterviewsQuerySchema)) query: ListInterviewsQuery) {
    return this.interviews.list(query);
  }

  @Get('by-application/:applicationId')
  async listForApplication(@Param('applicationId', ParseUUIDPipe) applicationId: string) {
    return this.interviews.listForApplication(applicationId);
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createInterviewSchema) })
  async create(
    @Body(new ZodValidationPipe(createInterviewSchema)) body: CreateInterviewInput,
    @Req() req: Request,
  ) {
    return this.interviews.create(body, req.client ?? 'web');
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return this.interviews.get(id);
  }

  @Patch(':id')
  @ApiBody({ schema: zodBodySchema(updateInterviewSchema) })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateInterviewSchema)) body: UpdateInterviewInput,
    @Req() req: Request,
  ) {
    return this.interviews.update(id, body, req.client ?? 'web');
  }

  @Post(':id/cancel')
  async cancel(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.interviews.cancel(id, req.client ?? 'web');
  }

  @Post(':id/done')
  async done(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.interviews.markDone(id, req.client ?? 'web');
  }

  @Get(':id/prep')
  @ApiOperation({ summary: 'Ficha de preparación: solo datos guardados, cada bloque con su procedencia (nada generado).' })
  async prepSheet(@Param('id', ParseUUIDPipe) id: string) {
    return this.prep.prep(id);
  }

  @Post(':id/thank-you')
  @ApiOperation({ summary: 'Crea un borrador de agradecimiento (solo entrevista DONE). Nunca envía.' })
  @ApiBody({ schema: zodBodySchema(thankYouSchema) })
  async thankYouDraft(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(thankYouSchema)) body: ThankYouInput,
    @Req() req: Request,
  ) {
    return this.thankYou.prepare(id, body, req.client ?? 'web');
  }

  @Get(':id/ics')
  @ApiOperation({ summary: 'Descarga el .ics de la entrevista (RFC 5545, METHOD:PUBLISH). Registra la descarga (icsDownloadedSequence).' })
  @ApiProduces('text/calendar')
  async ics(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const { filename, body } = await this.interviews.ics(id);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return body;
  }
}
