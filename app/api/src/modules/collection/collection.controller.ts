// Rutas de la recogida. GET /channels estaba en MarketController: aquí conserva todos
// sus campos y añade los de la lectura diaria. POST /channels (canales anotados a mano)
// sigue allí. Las escrituras son @WebOnly: el asistente propone y una persona confirma.
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit, SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { RequirePermission, WebOnly } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { viewerOf } from '../../core/context/identity.js';
import { Ctx, tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { PageReaderService } from './authoring/page-reader.service.js';
import { RecipeApprovalService } from './authoring/recipe-approval.service.js';
import { RecipeTestsService } from './authoring/recipe-tests.service.js';
import { ChannelsService } from './channels.service.js';
import {
  ApproveStrategySchema, ChannelsQuerySchema, CollectionChannelDetailSchema, CollectionChannelsSchema, CreateStrategySchema, CreateWebChannelSchema, ReadPageResultSchema, ReadPageSchema,
  RunSchema, RunsPageSchema, RunsQuerySchema, StrategiesSchema, StrategyDetailSchema, UpdateChannelSchema,
} from './collection.schemas.js';
import { OkSchema } from '../market/market.schemas.js';
import { RunsService } from './runs.service.js';

@ApiTags('collection')
@Controller('channels')
export class CollectionChannelsController {
  constructor(
    private readonly channels: ChannelsService,
    private readonly runs: RunsService,
    private readonly recipes: RecipeTestsService,
  ) {}

  // No es POST /channels: esa crea los que se anotan a mano y pide otro permiso.
  @Post('web')
  @RequirePermission('canales.gestionar')
  @WebOnly()
  @Audit('canales.crear', 'source_channel')
  @ApiBody({ schema: zodBodySchema(CreateWebChannelSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(CollectionChannelDetailSchema) })
  create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateWebChannelSchema)) body: z.infer<typeof CreateWebChannelSchema>) {
    return this.channels.create(ctx, body);
  }

  @Get(':id/strategies')
  @RequirePermission('estrategias.ver')
  @ApiOkResponse({ schema: zodBodySchema(StrategiesSchema) })
  strategies(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.recipes.list(ctx, id);
  }

  // También el asistente: un borrador no lee nada a diario hasta que una persona lo aprueba.
  @Post(':id/strategies')
  @RequirePermission('canales.gestionar')
  @Audit('estrategias.crear', 'strategy')
  @ApiBody({ schema: zodBodySchema(CreateStrategySchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(StrategyDetailSchema) })
  createStrategy(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(CreateStrategySchema)) body: z.infer<typeof CreateStrategySchema>) {
    return this.recipes.createDraft(ctx, id, body);
  }

  @Get()
  @RequirePermission('canales.ver')
  @ZodApiQuery(ChannelsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(CollectionChannelsSchema) })
  list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(ChannelsQuerySchema)) q: z.infer<typeof ChannelsQuerySchema>) {
    return this.channels.list(ctx, q);
  }

  @Get(':id')
  @RequirePermission('canales.ver')
  @ApiOkResponse({ schema: zodBodySchema(CollectionChannelDetailSchema) })
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.channels.get(ctx, id);
  }

  @Patch(':id')
  @RequirePermission('canales.gestionar')
  @WebOnly()
  @Audit('canales.editar', 'source_channel')
  @ApiBody({ schema: zodBodySchema(UpdateChannelSchema) })
  @ApiOkResponse({ schema: zodBodySchema(CollectionChannelDetailSchema) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateChannelSchema)) body: z.infer<typeof UpdateChannelSchema>) {
    return this.channels.update(ctx, id, body);
  }

  @Delete(':id')
  @RequirePermission('canales.gestionar')
  @WebOnly()
  @Audit('canales.archivar', 'source_channel')
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  archive(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.channels.archive(ctx, id);
  }

  @Post(':id/runs')
  @RequirePermission('ejecuciones.lanzar')
  @WebOnly()
  @Audit('ejecuciones.lanzar', 'scrape_run')
  @ApiCreatedResponse({ schema: zodBodySchema(RunSchema) })
  run(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.runs.request(viewerOf(ctx), id);
  }
}

@ApiTags('collection')
@Controller('runs')
export class RunsController {
  constructor(private readonly runs: RunsService) {}

  @Get()
  @RequirePermission('ejecuciones.ver')
  @ZodApiQuery(RunsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(RunsPageSchema) })
  list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(RunsQuerySchema)) q: z.infer<typeof RunsQuerySchema>) {
    return this.runs.list(tenantOf(ctx), q);
  }

  @Get(':id')
  @RequirePermission('ejecuciones.ver')
  @ApiOkResponse({ schema: zodBodySchema(RunSchema) })
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.runs.get(tenantOf(ctx), id);
  }

  @Post(':id/cancel')
  @RequirePermission('ejecuciones.lanzar')
  @WebOnly()
  @Audit('ejecuciones.cancelar', 'scrape_run')
  @ApiCreatedResponse({ schema: zodBodySchema(RunSchema) })
  cancel(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.runs.cancel(viewerOf(ctx), id);
  }
}

@ApiTags('collection')
@Controller('strategies')
export class StrategiesController {
  constructor(
    private readonly recipes: RecipeTestsService,
    private readonly approval: RecipeApprovalService,
  ) {}

  @Get(':id')
  @RequirePermission('estrategias.ver')
  @ApiOkResponse({ schema: zodBodySchema(StrategyDetailSchema) })
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.recipes.get(ctx, id);
  }

  @Post(':id/test')
  @RequirePermission('canales.gestionar')
  @Audit('estrategias.probar', 'strategy')
  @ApiCreatedResponse({ schema: zodBodySchema(StrategyDetailSchema) })
  test(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.recipes.requestTest(ctx, id);
  }

  @Post(':id/approve')
  @RequirePermission('estrategias.aprobar')
  @WebOnly()
  @Audit('estrategias.aprobar', 'strategy')
  @ApiBody({ schema: zodBodySchema(ApproveStrategySchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(StrategyDetailSchema) })
  approve(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(ApproveStrategySchema)) body: z.infer<typeof ApproveStrategySchema>) {
    return this.approval.approve(ctx, id, body.dailyHour);
  }

  @Post(':id/restore')
  @RequirePermission('estrategias.aprobar')
  @WebOnly()
  @Audit('estrategias.restaurar', 'strategy')
  @ApiCreatedResponse({ schema: zodBodySchema(StrategyDetailSchema) })
  restore(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.approval.restore(ctx, id);
  }
}

@ApiTags('collection')
@Controller('pages')
export class PagesController {
  constructor(private readonly pages: PageReaderService) {}

  // Espera a la web: sin transacción abierta. El servicio deja su propia auditoría.
  @Post('read')
  @RequirePermission('canales.gestionar')
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(ReadPageSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(ReadPageResultSchema) })
  read(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(ReadPageSchema)) body: z.infer<typeof ReadPageSchema>) {
    return this.pages.read(ctx, body.url);
  }
}
