import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProfileService } from './profile.service.js';
import { updateBriefSchema, type UpdateBriefInput } from './resume-brief.js';

@ApiTags('profile')
@Controller('profile/resume-brief')
export class ResumeBriefController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  get() {
    return this.profile.getResumeBrief();
  }

  @Put()
  @ApiBody({ schema: zodBodySchema(updateBriefSchema) })
  update(@Body(new ZodValidationPipe(updateBriefSchema)) body: UpdateBriefInput, @Req() req: Request) {
    return this.profile.updateResumeBrief(body, req.client ?? 'web');
  }
}
