import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { CompanyEnrichmentService } from './company-enrichment.service.js';
import { enrichCompanySchema, enrichTargetsSchema, type EnrichCompanyInput, type EnrichTargetsInput } from './company-enrichment.schemas.js';

// RULE-008 / CON-009: el enriquecimiento web solo se lanza desde aquí, a
// petición; lo procesa el worker y la web sigue el estado por GET.
@ApiTags('company-enrichment')
@Controller()
export class CompanyEnrichmentController {
  constructor(private readonly enrichment: CompanyEnrichmentService) {}

  // mode AGENT: investigación con IA (claude -p en el worker); no exige web.
  @Post('companies/:id/enrich')
  @ApiBody({ schema: zodBodySchema(enrichCompanySchema), required: false })
  async enrich(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(enrichCompanySchema)) body: EnrichCompanyInput,
    @Req() req: Request,
  ) {
    return this.enrichment.enqueue(id, req.client ?? 'web', body.mode);
  }

  @Get('companies/:id/enrichment')
  async latest(@Param('id') id: string) {
    return this.enrichment.latestFor(id);
  }

  @Get('company-enrichments/:id')
  async get(@Param('id') id: string) {
    return this.enrichment.get(id);
  }

  @Post('company-targets/enrich')
  @ApiBody({ schema: zodBodySchema(enrichTargetsSchema) })
  async enrichTargets(
    @Body(new ZodValidationPipe(enrichTargetsSchema)) body: EnrichTargetsInput,
    @Req() req: Request,
  ) {
    return this.enrichment.enqueueForTargets(body.targetIds, req.client ?? 'web');
  }
}
