import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../auth/decorators.js';
import { zodBodySchema } from '../common/zod-openapi.js';
import { Ctx, tenantOf, type RequestCtx } from '../context/request-context.js';
import { HealthDetailsSchema } from './health.schemas.js';
import { HealthService } from './health.service.js';

// Aparte de GET /health, que es pública y no dice nada de dentro.
@ApiTags('health')
@Controller('health/details')
export class HealthDetailsController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @RequirePermission('ejecuciones.ver')
  @ApiOkResponse({ schema: zodBodySchema(HealthDetailsSchema) })
  details(@Ctx() ctx: RequestCtx) {
    return this.health.details(tenantOf(ctx));
  }
}
