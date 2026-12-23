import { Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Audit } from '../../../core/audit/audit.interceptor.js';
import { AcceptsSearchToken, RequirePermission } from '../../../core/auth/decorators.js';
import { Ctx, tenantOf, type RequestCtx } from '../../../core/context/request-context.js';
import { forbidden } from '../../../core/errors/app-error.js';
import { WebSearchService } from './web-search.service.js';

// Interna: la llama web-search-hook.ts antes de cada búsqueda de Claude. La empresa sale
// del token; no tiene cuerpo ni parámetros.
@ApiTags('assistant')
@Controller('assistant/web-searches')
export class WebSearchController {
  constructor(private readonly searches: WebSearchService) {}

  @Post()
  @RequirePermission('ia.usar')
  @AcceptsSearchToken()
  @Audit('assistant.web_search', 'WebSearch')
  @HttpCode(200)
  take(@Ctx() ctx: RequestCtx) {
    if (!ctx.agent) throw forbidden();
    return this.searches.take(tenantOf(ctx));
  }
}
