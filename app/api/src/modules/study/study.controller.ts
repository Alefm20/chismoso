// Estudio de mercado: qué se ofrece más, quién lo ofrece y hacia dónde va el precio.
// Todo es lectura y pide estudio.ver.
import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { RequirePermission } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';
import { ReportsService } from './reports.service.js';
import { StudyQueries } from './study-queries.service.js';
import {
  MostOfferedQuerySchema, MostOfferedSchema, OverviewQuerySchema, OverviewSchema, PositionSchema, ReportSchema, ReportsPageSchema, ReportsQuerySchema,
  ShareQuerySchema, ShareSchema, TrendsQuerySchema, TrendsSchema,
} from './study.schemas.js';

@ApiTags('study')
@Controller('study')
export class StudyController {
  constructor(
    private readonly queries: StudyQueries,
    private readonly reports: ReportsService,
  ) {}

  @Get('overview')
  @RequirePermission('estudio.ver')
  @ZodApiQuery(OverviewQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(OverviewSchema) })
  overview(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(OverviewQuerySchema)) q: z.infer<typeof OverviewQuerySchema>) {
    return this.queries.overview(ctx, q);
  }

  @Get('most-offered')
  @RequirePermission('estudio.ver')
  @ZodApiQuery(MostOfferedQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(MostOfferedSchema) })
  mostOffered(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(MostOfferedQuerySchema)) q: z.infer<typeof MostOfferedQuerySchema>) {
    return this.queries.mostOffered(ctx, q);
  }

  @Get('trends')
  @RequirePermission('estudio.ver')
  @ZodApiQuery(TrendsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(TrendsSchema) })
  trends(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(TrendsQuerySchema)) q: z.infer<typeof TrendsQuerySchema>) {
    return this.queries.trends(ctx, q);
  }

  @Get('share')
  @RequirePermission('estudio.ver')
  @ZodApiQuery(ShareQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(ShareSchema) })
  share(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(ShareQuerySchema)) q: z.infer<typeof ShareQuerySchema>) {
    return this.queries.share(ctx, q);
  }

  @Get('position/:productId')
  @RequirePermission('estudio.ver')
  @ApiOkResponse({ schema: zodBodySchema(PositionSchema) })
  position(@Ctx() ctx: RequestCtx, @Param('productId') productId: string) {
    return this.queries.position(ctx, productId);
  }

  @Get('reports')
  @RequirePermission('estudio.ver')
  @ZodApiQuery(ReportsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(ReportsPageSchema) })
  listReports(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(ReportsQuerySchema)) q: z.infer<typeof ReportsQuerySchema>) {
    return this.reports.list(ctx, q);
  }

  @Get('reports/:id')
  @RequirePermission('estudio.ver')
  @ApiOkResponse({ schema: zodBodySchema(ReportSchema) })
  getReport(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.reports.get(ctx, id);
  }
}
