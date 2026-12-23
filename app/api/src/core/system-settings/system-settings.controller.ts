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
import { SkipAuditTx } from '../audit/audit.interceptor.js';
import { RequirePermission } from '../auth/decorators.js';
import { viewerOf } from '../context/identity.js';
import { Ctx, tenantOf, type RequestCtx } from '../context/request-context.js';

@ApiTags('system-settings')
@Controller('system-settings')
export class SystemSettingsController {
  constructor(private readonly settings: SystemSettingsService) {}

  @Get()
  @RequirePermission('ia.usar')
  async get(@Ctx() ctx: RequestCtx) {
    return this.settings.get(tenantOf(ctx));
  }

  @Put()
  @RequirePermission('ia.configurar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(updateSystemSettingsSchema) })
  async update(
    @Body(new ZodValidationPipe(updateSystemSettingsSchema)) body: UpdateSystemSettingsInput,
    @Req() req: Request,
    @Ctx() ctx: RequestCtx,
  ) {
    return this.settings.update(viewerOf(ctx), body, req.client ?? 'web');
  }

  @Post('kill-switch')
  @RequirePermission('ia.configurar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(killSwitchSchema) })
  async killSwitch(
    @Body(new ZodValidationPipe(killSwitchSchema)) body: KillSwitchInput,
    @Req() req: Request,
    @Ctx() ctx: RequestCtx,
  ) {
    return this.settings.setKillSwitch(viewerOf(ctx), body.enabled, req.client ?? 'web');
  }
}
