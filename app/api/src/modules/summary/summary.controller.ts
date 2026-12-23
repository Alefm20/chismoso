import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodApiQuery } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { SummaryService } from './summary.service.js';
import { summaryQuerySchema, type SummaryQuery } from './summary.schemas.js';
import { RequirePermission } from '../../core/auth/decorators.js';
import { viewerOf } from '../../core/context/identity.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';

@ApiTags('summary')
@Controller('summary')
export class SummaryController {
  constructor(private readonly summary: SummaryService) {}

  // Datos del Resumen del dashboard en una sola petición ligera.
  @Get()
  @RequirePermission('empresa.ver')
  @ZodApiQuery(summaryQuerySchema)
  async get(
    @Ctx() ctx: RequestCtx,
    @Query(new ZodValidationPipe(summaryQuerySchema)) query: SummaryQuery,
  ) {
    return this.summary.get(viewerOf(ctx), query.period);
  }
}
