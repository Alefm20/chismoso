import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { SourcesService } from './sources.service.js';
import {
  createSourceSchema,
  updateSourceSchema,
  type CreateSourceInput,
  type UpdateSourceInput,
} from './sources.schemas.js';

@ApiTags('sources')
@Controller('sources')
export class SourcesController {
  constructor(private readonly sources: SourcesService) {}

  @Get()
  async list() {
    return this.sources.list();
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createSourceSchema) })
  async create(
    @Body(new ZodValidationPipe(createSourceSchema)) body: CreateSourceInput,
    @Req() req: Request,
  ) {
    return this.sources.create(body, req.client ?? 'web');
  }

  @Post(':id/test')
  async test(@Param('id') id: string) {
    return this.sources.test(id);
  }

  @Patch(':id')
  @ApiBody({ schema: zodBodySchema(updateSourceSchema) })
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateSourceSchema)) body: UpdateSourceInput,
    @Req() req: Request,
  ) {
    return this.sources.update(id, body, req.client ?? 'web');
  }
}
