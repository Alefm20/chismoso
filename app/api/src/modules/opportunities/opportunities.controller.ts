import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { OpportunitiesService } from './opportunities.service.js';
import {
  createManualOpportunitySchema,
  createOpportunitySchema,
  listOpportunitiesQuerySchema,
  type CreateManualOpportunityInput,
  type CreateOpportunityInput,
  type ListOpportunitiesQuery,
} from './opportunities.schemas.js';

@ApiTags('opportunities')
@Controller('opportunities')
export class OpportunitiesController {
  constructor(private readonly opportunities: OpportunitiesService) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(listOpportunitiesQuerySchema)) query: ListOpportunitiesQuery,
  ) {
    return this.opportunities.list(query);
  }

  @Post()
  @ApiBody({ schema: zodBodySchema(createOpportunitySchema) })
  async ingest(
    @Body(new ZodValidationPipe(createOpportunitySchema)) body: CreateOpportunityInput,
    @Req() req: Request,
  ) {
    return this.opportunities.ingest(body, req.client ?? 'web');
  }

  // Oferta pegada o adjunta (DEC-105). Antes de ':id' para no confundir la ruta.
  @Post('manual')
  @ApiBody({ schema: zodBodySchema(createManualOpportunitySchema) })
  async createManual(
    @Body(new ZodValidationPipe(createManualOpportunitySchema)) body: CreateManualOpportunityInput,
    @Req() req: Request,
  ) {
    return this.opportunities.createManual(body, req.client ?? 'web');
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.opportunities.get(id);
  }

  @Patch(':id/verify')
  async verify(@Param('id') id: string, @Req() req: Request) {
    return this.opportunities.verify(id, req.client ?? 'web');
  }

  // RULE-006: endpoint de mantenimiento; en producción lo invoca un cron
  // (fuera de este slice), aquí queda listo para que ese cron lo llame.
  @Post('sweep-stale')
  async sweepStale() {
    return this.opportunities.sweepStale();
  }
}
