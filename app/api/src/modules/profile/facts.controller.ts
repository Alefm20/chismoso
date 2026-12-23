import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProfileService } from './profile.service.js';
import {
  createFactSchema,
  listFactsQuerySchema,
  reviewFactSchema,
  type CreateFactInput,
  type ListFactsQuery,
  type ReviewFactInput,
} from './profile.schemas.js';

@ApiTags('profile')
@Controller('profile/facts')
export class FactsController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  async list(@Query(new ZodValidationPipe(listFactsQuerySchema)) query: ListFactsQuery) {
    return this.profile.listFacts(query.status);
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createFactSchema) })
  async create(
    @Body(new ZodValidationPipe(createFactSchema)) body: CreateFactInput,
    @Req() req: Request,
  ) {
    return this.profile.createFact(body, req.client ?? 'web');
  }

  @Patch(':id')
  @ApiBody({ schema: zodBodySchema(reviewFactSchema) })
  async review(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewFactSchema)) body: ReviewFactInput,
    @Req() req: Request,
  ) {
    return this.profile.reviewFact(id, body, req.client ?? 'web');
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: Request) {
    await this.profile.deleteFact(id, req.client ?? 'web');
    return { ok: true };
  }
}
