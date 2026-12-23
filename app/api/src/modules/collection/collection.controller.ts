// Rutas de la recogida. GET /channels estaba en MarketController: aquí conserva todos
// sus campos y añade los de la lectura diaria. POST /channels (canales anotados a mano)
// sigue allí. Las escrituras son @WebOnly: el asistente propone y una persona confirma.
import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit } from '../../core/audit/audit.interceptor.js';
import { RequirePermission, WebOnly } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { viewerOf } from '../../core/context/identity.js';
import { Ctx, tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { ChannelsService } from './channels.service.js';
import { CollectionChannelDetailSchema, CollectionChannelsSchema, RunSchema, RunsPageSchema, RunsQuerySchema, UpdateChannelSchema } from './collection.schemas.js';
import { RunsService } from './runs.service.js';

@ApiTags('collection')
@Controller('channels')
export class CollectionChannelsController {
  constructor(
    private readonly channels: ChannelsService,
    private readonly runs: RunsService,
  ) {}

  @Get()
  @RequirePermission('canales.ver')
  @ApiOkResponse({ schema: zodBodySchema(CollectionChannelsSchema) })
  list(@Ctx() ctx: RequestCtx) {
    return this.channels.list(ctx);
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
