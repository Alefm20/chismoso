// Rutas /store. Lectura con tienda.ver; pedir una lectura y unir, con
// tienda.configurar, que el plugin del asistente no tiene nunca.
import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit } from '../../core/audit/audit.interceptor.js';
import { RequirePermission } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { Ctx, tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { HistoryQuerySchema, HistorySchema, LinkSchema, ProductsPageSchema, ProductsQuerySchema, RunSchema, StatusSchema, StoreProductSchema } from './store.schemas.js';
import { StoreProductsService } from './store-products.service.js';
import { CREATE_ACTION, UNLINK_ACTION } from './own-products.service.js';
import { LINK_ACTION, StoreSyncService } from './store-sync.service.js';

@ApiTags('store')
@Controller('store')
export class StoreController {
  constructor(
    private readonly sync: StoreSyncService,
    private readonly products: StoreProductsService,
  ) {}

  @Get('status')
  @RequirePermission('tienda.ver')
  @ApiOkResponse({ schema: zodBodySchema(StatusSchema) })
  status(@Ctx() ctx: RequestCtx) {
    return this.sync.status(tenantOf(ctx));
  }

  @Post('sync')
  @RequirePermission('tienda.configurar')
  @Audit('tienda.leer', 'store_sync_run')
  @ApiCreatedResponse({ schema: zodBodySchema(RunSchema) })
  request(@Ctx() ctx: RequestCtx) {
    return this.sync.request({ tenantId: tenantOf(ctx), userId: ctx.userId });
  }

  @Get('products')
  @RequirePermission('tienda.ver')
  @ZodApiQuery(ProductsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(ProductsPageSchema) })
  list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(ProductsQuerySchema)) q: z.infer<typeof ProductsQuerySchema>) {
    return this.products.list(tenantOf(ctx), q);
  }

  @Get('products/:id/history')
  @RequirePermission('tienda.ver')
  @ZodApiQuery(HistoryQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(HistorySchema) })
  history(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Query(new AppZodPipe(HistoryQuerySchema)) q: z.infer<typeof HistoryQuerySchema>) {
    return this.products.history(tenantOf(ctx), id, q);
  }

  @Put('products/:id/link')
  @RequirePermission('tienda.configurar')
  @Audit(LINK_ACTION, 'store_product')
  @ApiBody({ schema: zodBodySchema(LinkSchema) })
  @ApiOkResponse({ schema: zodBodySchema(StoreProductSchema) })
  link(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(LinkSchema)) body: z.infer<typeof LinkSchema>) {
    return this.products.link(tenantOf(ctx), id, body.productId);
  }

  @Post('products/:id/product')
  @RequirePermission('tienda.configurar')
  @Audit(CREATE_ACTION, 'tenant_product')
  @ApiCreatedResponse({ schema: zodBodySchema(StoreProductSchema) })
  createProduct(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.products.createProduct(tenantOf(ctx), id);
  }

  @Delete('products/:id/link')
  @RequirePermission('tienda.configurar')
  @Audit(UNLINK_ACTION, 'store_product')
  @ApiOkResponse({ schema: zodBodySchema(StoreProductSchema) })
  unlink(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.products.unlink(tenantOf(ctx), id);
  }
}
