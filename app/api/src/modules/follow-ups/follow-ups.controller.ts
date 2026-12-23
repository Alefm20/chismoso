import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { FollowUpsService } from './follow-ups.service.js';
import {
  createFollowUpSchema,
  updateFollowUpSchema,
  type CreateFollowUpInput,
  type UpdateFollowUpInput,
} from './follow-ups.schemas.js';

@ApiTags('follow-ups')
@Controller()
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @Get('follow-ups/due')
  async listDue() {
    return this.followUps.listDue();
  }

  @Get('applications/:applicationId/follow-ups')
  async listForApplication(@Param('applicationId') applicationId: string) {
    return this.followUps.listForApplication(applicationId);
  }

  @Post('applications/:applicationId/follow-ups')
  @ApiBody({ schema: zodBodySchema(createFollowUpSchema) })
  async create(
    @Param('applicationId') applicationId: string,
    @Body(new ZodValidationPipe(createFollowUpSchema)) body: CreateFollowUpInput,
    @Req() req: Request,
  ) {
    return this.followUps.create(applicationId, body, req.client ?? 'web');
  }

  @Patch('follow-ups/:id')
  @ApiBody({ schema: zodBodySchema(updateFollowUpSchema) })
  async updateStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateFollowUpSchema)) body: UpdateFollowUpInput,
    @Req() req: Request,
  ) {
    return this.followUps.updateStatus(id, body, req.client ?? 'web');
  }
}
