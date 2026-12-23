// Emparejar ofertas con nuestros productos. Ver la cola: ofertas.ver. Decidir y buscar
// sugerencias: ofertas.editar y solo desde la web; el asistente propone.
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit, SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { RequirePermission, WebOnly } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';
import { ManualMatchSchema, MatchQueueQuerySchema, MatchQueueSchema, MatchSchema, SuggestResultSchema } from './market.schemas.js';
import { MatchesService } from './matches.service.js';

@ApiTags('market')
@Controller('matches')
export class MatchesController {
  constructor(private readonly matches: MatchesService) {}

  @Get('queue')
  @RequirePermission('ofertas.ver')
  @ZodApiQuery(MatchQueueQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(MatchQueueSchema) })
  queue(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(MatchQueueQuerySchema)) q: z.infer<typeof MatchQueueQuerySchema>) {
    return this.matches.queue(ctx, q);
  }

  // Por lotes: cada uno audita en su propia transacción.
  @Post('suggest')
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @SkipAuditTx()
  @ApiCreatedResponse({ schema: zodBodySchema(SuggestResultSchema) })
  suggest(@Ctx() ctx: RequestCtx) {
    return this.matches.suggestAll(ctx);
  }

  @Post(':id/confirm')
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @Audit('ofertas.emparejar.confirmar', 'offer_product_match')
  @ApiCreatedResponse({ schema: zodBodySchema(MatchSchema) })
  confirm(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.matches.confirm(ctx, id);
  }

  @Post(':id/reject')
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @Audit('ofertas.emparejar.rechazar', 'offer_product_match')
  @ApiCreatedResponse({ schema: zodBodySchema(MatchSchema) })
  reject(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.matches.reject(ctx, id);
  }
}

@ApiTags('market')
@Controller('offers')
export class OfferMatchController {
  constructor(private readonly matches: MatchesService) {}

  @Post(':id/match')
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @Audit('ofertas.emparejar.elegir', 'offer_product_match')
  @ApiBody({ schema: zodBodySchema(ManualMatchSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(MatchSchema) })
  manual(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(ManualMatchSchema)) body: z.infer<typeof ManualMatchSchema>) {
    return this.matches.manual(ctx, id, body);
  }
}
