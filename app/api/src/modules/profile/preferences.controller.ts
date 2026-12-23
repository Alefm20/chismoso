import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProfileService } from './profile.service.js';
import { updatePreferencesSchema, type UpdatePreferencesInput } from './profile.schemas.js';

@ApiTags('profile')
@Controller('profile/preferences')
export class PreferencesController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  async get() {
    return this.profile.getPreferences();
  }

  @Patch()
  @ApiBody({ schema: zodBodySchema(updatePreferencesSchema) })
  async update(
    @Body(new ZodValidationPipe(updatePreferencesSchema)) body: UpdatePreferencesInput,
    @Req() req: Request,
  ) {
    return this.profile.updatePreferences(body, req.client ?? 'web');
  }
}
