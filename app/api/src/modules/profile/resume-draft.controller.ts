import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProfileService } from './profile.service.js';
import { saveDraftSchema, type SaveDraftInput } from './resume-draft.schemas.js';
import { ResumeGenerationService } from './resume-generation/resume-generation.service.js';

// Borrador interno con el que el asistente arma las versiones del CV. No es una
// versión ni se muestra en Perfil.
@ApiTags('profile')
@Controller('profile/resume-draft')
export class ResumeDraftController {
  constructor(
    private readonly profile: ProfileService,
    private readonly generation: ResumeGenerationService,
  ) {}

  @Get()
  get() {
    return this.profile.getResumeMaster();
  }

  @Put()
  @ApiBody({ schema: zodBodySchema(saveDraftSchema) })
  save(@Body(new ZodValidationPipe(saveDraftSchema)) body: SaveDraftInput, @Req() req: Request) {
    return this.generation.saveDraft(body.content, body.sourceResumeId, req.client ?? 'web');
  }
}
