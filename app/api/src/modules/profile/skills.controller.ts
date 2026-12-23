import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProfileService } from './profile.service.js';
import { setSkillsSchema, type SetSkillsInput } from './profile.schemas.js';

@ApiTags('profile')
@Controller('profile/skills')
export class SkillsController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  async list() {
    return this.profile.listSkills();
  }

  @Get('suggestions')
  async suggestions() {
    return this.profile.suggestSkills();
  }

  @Put()
  @ApiBody({ schema: zodBodySchema(setSkillsSchema) })
  async set(
    @Body(new ZodValidationPipe(setSkillsSchema)) body: SetSkillsInput,
    @Req() req: Request,
  ) {
    return this.profile.setSkills(body, req.client ?? 'web');
  }
}
