import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ApplicationPackageService } from './application-package.service.js';
import { ApplicationsService } from './applications.service.js';
import {
  createApplicationSchema,
  createArtifactSchema,
  createAttemptSchema,
  markPresentedSchema,
  type CreateArtifactInput,
  type CreateAttemptInput,
  type MarkPresentedInput,
  updateStageSchema,
  type CreateApplicationInput,
  type UpdateStageInput,
} from './applications.schemas.js';

@ApiTags('applications')
@Controller('applications')
export class ApplicationsController {
  constructor(
    private readonly applications: ApplicationsService,
    private readonly pkg: ApplicationPackageService,
  ) {}

  @Get()
  async list() {
    return this.applications.list();
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createApplicationSchema) })
  async create(
    @Body(new ZodValidationPipe(createApplicationSchema)) body: CreateApplicationInput,
    @Req() req: Request,
  ) {
    return this.applications.create(body, req.client ?? 'web');
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.applications.getDetailed(id);
  }

  @Get(':id/history')
  async history(@Param('id') id: string) {
    return this.applications.history(id);
  }

  @Patch(':id/stage')
  @ApiBody({ schema: zodBodySchema(updateStageSchema) })
  async updateStage(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateStageSchema)) body: UpdateStageInput,
    @Req() req: Request,
  ) {
    return this.applications.updateStage(id, body, req.client ?? 'web');
  }

  @Get(':id/artifacts')
  async listArtifacts(@Param('id') id: string) {
    return this.pkg.listArtifacts(id);
  }

  @Post(':id/artifacts')
  @ApiBody({ schema: zodBodySchema(createArtifactSchema) })
  async createArtifact(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createArtifactSchema)) body: CreateArtifactInput,
    @Req() req: Request,
  ) {
    return this.pkg.createArtifact(id, body, req.client ?? 'web');
  }

  // Descarga de un artefacto (verifica su sha256). Solo la persona: el agente no lee ficheros del paquete.
  @Get(':id/artifacts/:artifactId/file')
  async downloadArtifact(@Param('id') id: string, @Param('artifactId') artifactId: string, @Req() req: Request, @Res() res: Response) {
    if (req.client === 'plugin') throw new ForbiddenException('downloading an artifact is reserved to the person');
    const { artifact, bytes } = await this.pkg.readArtifactBytes(id, artifactId);
    const pdf = artifact.kind.endsWith('_PDF');
    const name = (artifact.filename ?? `${artifact.kind.toLowerCase()}-v${artifact.version}.${pdf ? 'pdf' : 'txt'}`).replace(/[^\w.\- ]+/g, '_');
    res.setHeader('Content-Type', pdf ? 'application/pdf' : 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(bytes);
  }

  @Get(':id/attempts')
  async listAttempts(@Param('id') id: string) {
    return this.pkg.listAttempts(id);
  }

  @Post(':id/attempts')
  @ApiBody({ schema: zodBodySchema(createAttemptSchema) })
  async createAttempt(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createAttemptSchema)) body: CreateAttemptInput,
    @Req() req: Request,
  ) {
    return this.pkg.createAttempt(id, body, req.client ?? 'web');
  }

  @Patch(':id/attempts/:attemptId/presented')
  @ApiBody({ schema: zodBodySchema(markPresentedSchema) })
  async markPresented(
    @Param('id') id: string,
    @Param('attemptId') attemptId: string,
    @Body(new ZodValidationPipe(markPresentedSchema)) body: MarkPresentedInput,
    @Req() req: Request,
  ) {
    return this.pkg.markPresented(id, attemptId, body, req.client ?? 'web');
  }
}
