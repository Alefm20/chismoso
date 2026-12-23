import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodApiQuery } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { SummaryService } from './summary.service.js';
import { summaryQuerySchema, type SummaryQuery } from './summary.schemas.js';
import { ProvisionalOwner } from '../../core/auth/decorators.js';

@ApiTags('summary')
@ProvisionalOwner()
@Controller('summary')
export class SummaryController {
  constructor(private readonly summary: SummaryService) {}

  // Datos del Resumen del dashboard en una sola petición ligera.
  @Get()
  @ZodApiQuery(summaryQuerySchema)
  async get(
    @Query(new ZodValidationPipe(summaryQuerySchema)) query: SummaryQuery,
  ) {
    return this.summary.get(query.period);
  }
}
