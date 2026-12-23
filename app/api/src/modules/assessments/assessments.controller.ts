import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { AssessmentsService } from './assessments.service.js';
import {
  createAssessmentSchema,
  listAssessmentsQuerySchema,
  setExplanationSchema,
  type CreateAssessmentInput,
  type ListAssessmentsQuery,
  type SetExplanationInput,
} from './assessments.schemas.js';

@ApiTags('assessments')
@Controller('assessments')
export class AssessmentsController {
  constructor(private readonly assessments: AssessmentsService) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(listAssessmentsQuerySchema)) query: ListAssessmentsQuery,
  ) {
    return this.assessments.list(query);
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createAssessmentSchema) })
  async create(
    @Body(new ZodValidationPipe(createAssessmentSchema)) body: CreateAssessmentInput,
    @Req() req: Request,
  ) {
    return this.assessments.create(body, req.client ?? 'web');
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.assessments.get(id);
  }

  @Patch(':id/explanation')
  @ApiBody({ schema: zodBodySchema(setExplanationSchema) })
  async setExplanation(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(setExplanationSchema)) body: SetExplanationInput,
    @Req() req: Request,
  ) {
    return this.assessments.setExplanation(id, body, req.client ?? 'web');
  }
}
