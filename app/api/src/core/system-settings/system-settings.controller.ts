import { Body, Controller, Get, Post, Put, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../common/zod-openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SystemSettingsService } from './system-settings.service.js';
import {
  killSwitchSchema,
  updateSystemSettingsSchema,
  type KillSwitchInput,
  type UpdateSystemSettingsInput,
} from './system-settings.schemas.js';
import { ProvisionalOwner } from '../auth/decorators.js';

@ApiTags('system-settings')
@ProvisionalOwner()
@Controller('system-settings')
export class SystemSettingsController {
  constructor(private readonly settings: SystemSettingsService) {}

  @Get()
  async get() {
    return this.settings.get();
  }

  @Put()
  @ApiBody({ schema: zodBodySchema(updateSystemSettingsSchema) })
  async update(
    @Body(new ZodValidationPipe(updateSystemSettingsSchema)) body: UpdateSystemSettingsInput,
    @Req() req: Request,
  ) {
    return this.settings.update(body, req.client ?? 'web');
  }

  @Post('kill-switch')
  @ApiBody({ schema: zodBodySchema(killSwitchSchema) })
  async killSwitch(
    @Body(new ZodValidationPipe(killSwitchSchema)) body: KillSwitchInput,
    @Req() req: Request,
  ) {
    return this.settings.setKillSwitch(body.enabled, req.client ?? 'web');
  }
}
