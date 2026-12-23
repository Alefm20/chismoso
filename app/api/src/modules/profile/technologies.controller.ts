import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProfileService } from './profile.service.js';
import { createTechnologySchema, type CreateTechnologyInput } from './profile.schemas.js';

@ApiTags('profile')
@Controller('profile/technologies')
export class TechnologiesController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  async list() {
    return this.profile.listTechnologies();
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createTechnologySchema) })
  async create(
    @Body(new ZodValidationPipe(createTechnologySchema)) body: CreateTechnologyInput,
    @Req() req: Request,
  ) {
    return this.profile.addTechnology(body, req.client ?? 'web');
  }
}
