import { Body, Controller, Get, HttpCode, Post, Put, Req } from '@nestjs/common';
import { ApiBody, ApiForbiddenResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import {
  personalPrefillDocSchema,
  personalPreviewDocSchema,
  personalProfileSchema,
  personalViewDocSchema,
  renderPersonalPreview, type PersonalProfileInput } from './personal-profile.js';
import { ProfileService } from './profile.service.js';

// Datos personales (REQ-044): identidad y enlaces que firman los correos.
@ApiTags('profile')
@Controller('profile/personal')
export class PersonalController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  @ApiOkResponse({ schema: zodBodySchema(personalViewDocSchema) })
  async get() {
    return this.profile.getPersonal();
  }

  @Put()
  @ApiOkResponse({ schema: zodBodySchema(personalViewDocSchema) })
  @ApiForbiddenResponse({ description: 'Solo la persona (dashboard) escribe sus datos personales.' })
  @ApiBody({ schema: zodBodySchema(personalProfileSchema) })
  async update(
    @Body(new ZodValidationPipe(personalProfileSchema)) body: PersonalProfileInput,
    @Req() req: Request,
  ) {
    return this.profile.updatePersonal(body, req.client ?? 'web');
  }

  // No escribe: propuesta desde el CV maestro y las preferencias.
  @Get('prefill')
  @ApiOkResponse({ schema: zodBodySchema(personalPrefillDocSchema) })
  async prefill() {
    return this.profile.prefillPersonal();
  }

  // No escribe: pie de correo renderizado con los datos del formulario.
  @Post('preview')
  @HttpCode(200)
  @ApiOkResponse({ schema: zodBodySchema(personalPreviewDocSchema) })
  @ApiBody({ schema: zodBodySchema(personalProfileSchema) })
  preview(@Body(new ZodValidationPipe(personalProfileSchema)) body: PersonalProfileInput) {
    return renderPersonalPreview(body);
  }
}
