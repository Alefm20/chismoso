import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ApplicationEmailService } from './application-email.service.js';
import {
  prepareApplicationSchema,
  previewEmailSchema,
  type PrepareApplicationInput,
  type PreviewEmailInput,
} from './application-email.schemas.js';

// Prepara, no aprueba ni envía: aprobar y enviar son de la persona (RULE-001).
@ApiTags('applications')
@Controller('applications')
export class ApplicationEmailController {
  constructor(private readonly email: ApplicationEmailService) {}

  @Post('prepare')
  @HttpCode(200)
  @ApiBody({ schema: zodBodySchema(prepareApplicationSchema) })
  prepare(@Body(new ZodValidationPipe(prepareApplicationSchema)) body: PrepareApplicationInput, @Req() req: Request) {
    return this.email.prepare(body.jobOpportunityId, req.client ?? 'web');
  }

  @Get(':id/email-template')
  chooseTemplate(@Param('id', ParseUUIDPipe) id: string) {
    return this.email.chooseTemplate(id);
  }

  @Post(':id/cv')
  @HttpCode(200)
  ensureCv(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.email.ensureCv(id, req.client ?? 'web');
  }

  // S12: el correo realmente enviado (solo lectura).
  @Get(':id/email-sent')
  sentEmail(@Param('id', ParseUUIDPipe) id: string) {
    return this.email.sentEmail(id);
  }

  @Post(':id/email-preview')
  @HttpCode(200)
  @ApiBody({ schema: zodBodySchema(previewEmailSchema) })
  preview(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(previewEmailSchema)) body: PreviewEmailInput, @Req() req: Request) {
    return this.email.preview(id, body, req.client ?? 'web');
  }
}

// Vista previa exacta de un borrador con plantilla (la que aprueba la persona).
@ApiTags('drafts')
@Controller('drafts')
export class DraftEmailPreviewController {
  constructor(private readonly email: ApplicationEmailService) {}

  @Get(':id/email-preview')
  preview(@Param('id', ParseUUIDPipe) id: string) {
    return this.email.previewDraft(id);
  }
}
