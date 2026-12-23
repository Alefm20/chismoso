// Rutas /fx. Lectura con tasas.ver; escritura con tasas.editar (las tasas,
// además, solo desde la empresa principal; ver FxService).
import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiParam, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit } from '../../core/audit/audit.interceptor.js';
import { RequirePermission, WebOnly } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { Ctx, tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import {
  ConvertQuerySchema,
  ConvertResultSchema,
  CreateRateSchema,
  ImportRatesSchema,
  ImportResultSchema,
  RateAtQuerySchema,
  RateAtSchema,
  RateSchema,
  RatesPageSchema,
  RatesQuerySchema,
  SeriesListSchema,
  SetUsageSchema,
  TodaySchema,
  UpdateRateSchema,
  UsageItemSchema,
  UsageListSchema,
  UsageParamSchema,
  USAGES,
} from './fx.schemas.js';
import { FxService } from './fx.service.js';

@ApiTags('fx')
@Controller('fx')
export class FxController {
  constructor(private readonly fx: FxService) {}

  @Get('series')
  @RequirePermission('tasas.ver')
  @ApiOkResponse({ schema: zodBodySchema(SeriesListSchema) })
  series(@Ctx() ctx: RequestCtx) {
    return this.fx.listSeries(tenantOf(ctx));
  }

  @Get('rates')
  @RequirePermission('tasas.ver')
  @ZodApiQuery(RatesQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(RatesPageSchema) })
  rates(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(RatesQuerySchema)) q: z.infer<typeof RatesQuerySchema>) {
    return this.fx.listRates(tenantOf(ctx), q);
  }

  @Get('rates/at')
  @RequirePermission('tasas.ver')
  @ZodApiQuery(RateAtQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(RateAtSchema) })
  rateAt(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(RateAtQuerySchema)) q: z.infer<typeof RateAtQuerySchema>) {
    return this.fx.rateAt(tenantOf(ctx), q.series, q.from, q.to, q.date);
  }

  @Get('convert')
  @RequirePermission('tasas.ver')
  @ZodApiQuery(ConvertQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(ConvertResultSchema) })
  convert(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(ConvertQuerySchema)) q: z.infer<typeof ConvertQuerySchema>) {
    return this.fx.convert(tenantOf(ctx), q);
  }

  @Get('today')
  @RequirePermission('tasas.ver')
  @ApiOkResponse({ schema: zodBodySchema(TodaySchema) })
  today(@Ctx() ctx: RequestCtx) {
    return this.fx.today(tenantOf(ctx));
  }

  @Get('usage')
  @RequirePermission('tasas.ver')
  @ApiOkResponse({ schema: zodBodySchema(UsageListSchema) })
  usage(@Ctx() ctx: RequestCtx) {
    return this.fx.listUsage(tenantOf(ctx));
  }

  @Post('rates')
  @RequirePermission('tasas.editar')
  @WebOnly()
  @Audit('tasas.crear', 'exchange_rate')
  @ApiBody({ schema: zodBodySchema(CreateRateSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(RateSchema) })
  create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateRateSchema)) body: z.infer<typeof CreateRateSchema>) {
    return this.fx.createRate(tenantOf(ctx), body);
  }

  @Post('rates/import')
  @RequirePermission('tasas.editar')
  @WebOnly()
  @Audit('tasas.importar', 'exchange_rate')
  @ApiBody({ schema: zodBodySchema(ImportRatesSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(ImportResultSchema) })
  import(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(ImportRatesSchema)) body: z.infer<typeof ImportRatesSchema>) {
    return this.fx.importRates(tenantOf(ctx), body);
  }

  @Patch('rates/:id')
  @RequirePermission('tasas.editar')
  @WebOnly()
  @Audit('tasas.corregir', 'exchange_rate')
  @ApiBody({ schema: zodBodySchema(UpdateRateSchema) })
  @ApiOkResponse({ schema: zodBodySchema(RateSchema) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateRateSchema)) body: z.infer<typeof UpdateRateSchema>) {
    return this.fx.updateRate(tenantOf(ctx), id, body.rate);
  }

  @Put('usage/:usage')
  @RequirePermission('tasas.editar')
  @WebOnly()
  @Audit('tasas.uso', 'tenant_rate_usage')
  @ApiParam({ name: 'usage', enum: USAGES })
  @ApiBody({ schema: zodBodySchema(SetUsageSchema) })
  @ApiOkResponse({ schema: zodBodySchema(UsageItemSchema) })
  setUsage(
    @Ctx() ctx: RequestCtx,
    @Param('usage', new AppZodPipe(UsageParamSchema)) usage: z.infer<typeof UsageParamSchema>,
    @Body(new AppZodPipe(SetUsageSchema)) body: z.infer<typeof SetUsageSchema>,
  ) {
    return this.fx.setUsage(tenantOf(ctx), usage, body.seriesKey);
  }
}
