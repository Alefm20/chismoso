// Rutas del catálogo.
// - Lectura: catalogo.ver.
// - Productos propios e importación: catalogo.editar.
// - Categorías y productos maestros (marca, modelo y atributos): crear pide
//   catalogo.editar, porque dar de alta un producto exige los dos; cambiarlos o
//   archivarlos, catalogo.maestro, que Compras no tiene: los ven todas las
//   empresas. Lo común solo se escribe además desde la principal (CatalogService).
// - Mercados: catalogo.maestro. Cambiar sus atributos o su medida afecta a todos
//   los productos del mercado.
// Todas las escrituras son @WebOnly: el asistente propone y una persona confirma.
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit, SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { RequirePermission, WebOnly } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';
import {
  CategoriesQuerySchema,
  CategoriesSchema,
  CategorySchema,
  CreateCategorySchema,
  CreateMasterProductSchema,
  CreateProductSchema,
  ImportCommitSchema,
  ImportPreviewSchema,
  ImportResultSchema,
  MarketSchema,
  MarketsSchema,
  MasterProductSchema,
  MasterProductsPageSchema,
  MasterProductsQuerySchema,
  OkSchema,
  ProductsQuerySchema,
  TenantProductSchema,
  TenantProductsPageSchema,
  UpdateCategorySchema,
  UpdateMarketSchema,
  UpdateMasterProductSchema,
  UpdateProductSchema,
} from './catalog.schemas.js';
import { CatalogService } from './catalog.service.js';
import { UploadErrorInterceptor } from './upload-error.interceptor.js';
import { MAX_IMPORT_BYTES, ProductsService, type UploadedXlsx } from './products.service.js';

@ApiTags('catalog')
@Controller('markets')
export class MarketsController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @RequirePermission('catalogo.ver')
  @ApiOkResponse({ schema: zodBodySchema(MarketsSchema) })
  list(@Ctx() ctx: RequestCtx) {
    return this.catalog.listMarkets(ctx);
  }

  @Get(':key')
  @RequirePermission('catalogo.ver')
  @ApiOkResponse({ schema: zodBodySchema(MarketSchema) })
  get(@Ctx() ctx: RequestCtx, @Param('key') key: string) {
    return this.catalog.getMarket(ctx, key);
  }

  @Patch(':key')
  @RequirePermission('catalogo.maestro')
  @WebOnly()
  @Audit('catalogo.mercado.editar', 'market')
  @ApiBody({ schema: zodBodySchema(UpdateMarketSchema) })
  @ApiOkResponse({ schema: zodBodySchema(MarketSchema) })
  update(@Ctx() ctx: RequestCtx, @Param('key') key: string, @Body(new AppZodPipe(UpdateMarketSchema)) body: z.infer<typeof UpdateMarketSchema>) {
    return this.catalog.updateMarket(ctx, key, body);
  }
}

@ApiTags('catalog')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @RequirePermission('catalogo.ver')
  @ZodApiQuery(CategoriesQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(CategoriesSchema) })
  list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(CategoriesQuerySchema)) q: z.infer<typeof CategoriesQuerySchema>) {
    return this.catalog.listCategories(ctx, q.market);
  }

  @Post()
  @RequirePermission('catalogo.editar')
  @WebOnly()
  @Audit('catalogo.categoria.crear', 'category')
  @ApiBody({ schema: zodBodySchema(CreateCategorySchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(CategorySchema) })
  create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateCategorySchema)) body: z.infer<typeof CreateCategorySchema>) {
    return this.catalog.createCategory(ctx, body);
  }

  @Patch(':id')
  @RequirePermission('catalogo.maestro')
  @WebOnly()
  @Audit('catalogo.categoria.editar', 'category')
  @ApiBody({ schema: zodBodySchema(UpdateCategorySchema) })
  @ApiOkResponse({ schema: zodBodySchema(CategorySchema) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateCategorySchema)) body: z.infer<typeof UpdateCategorySchema>) {
    return this.catalog.updateCategory(ctx, id, body);
  }

  @Delete(':id')
  @RequirePermission('catalogo.maestro')
  @WebOnly()
  @Audit('catalogo.categoria.archivar', 'category')
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  remove(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.catalog.archiveCategory(ctx, id);
  }
}

@ApiTags('catalog')
@Controller('master-products')
export class MasterProductsController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @RequirePermission('catalogo.ver')
  @ZodApiQuery(MasterProductsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(MasterProductsPageSchema) })
  list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(MasterProductsQuerySchema)) q: z.infer<typeof MasterProductsQuerySchema>) {
    return this.catalog.listMasterProducts(ctx, q);
  }

  @Get(':id')
  @RequirePermission('catalogo.ver')
  @ApiOkResponse({ schema: zodBodySchema(MasterProductSchema) })
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.catalog.getMasterProduct(ctx, id);
  }

  @Post()
  @RequirePermission('catalogo.editar')
  @WebOnly()
  @Audit('catalogo.maestro.crear', 'master_product')
  @ApiBody({ schema: zodBodySchema(CreateMasterProductSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(MasterProductSchema) })
  create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateMasterProductSchema)) body: z.infer<typeof CreateMasterProductSchema>) {
    return this.catalog.createMasterProduct(ctx, body);
  }

  @Patch(':id')
  @RequirePermission('catalogo.maestro')
  @WebOnly()
  @Audit('catalogo.maestro.editar', 'master_product')
  @ApiBody({ schema: zodBodySchema(UpdateMasterProductSchema) })
  @ApiOkResponse({ schema: zodBodySchema(MasterProductSchema) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateMasterProductSchema)) body: z.infer<typeof UpdateMasterProductSchema>) {
    return this.catalog.updateMasterProduct(ctx, id, body);
  }
}

@ApiTags('catalog')
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @RequirePermission('catalogo.ver')
  @ZodApiQuery(ProductsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(TenantProductsPageSchema) })
  list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(ProductsQuerySchema)) q: z.infer<typeof ProductsQuerySchema>) {
    return this.products.search(ctx, q);
  }

  @Post('import/preview')
  @RequirePermission('catalogo.editar')
  @WebOnly()
  @SkipAuditTx()
  @UseInterceptors(UploadErrorInterceptor, FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1, fields: 2 }, defParamCharset: 'utf8' }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary', description: 'Excel .xlsx, máximo 5 MB' } } } })
  @ApiCreatedResponse({ schema: zodBodySchema(ImportPreviewSchema) })
  preview(@Ctx() ctx: RequestCtx, @UploadedFile() file: UploadedXlsx | undefined) {
    return this.products.preview(ctx, file);
  }

  @Post('import/commit')
  @RequirePermission('catalogo.editar')
  @WebOnly()
  @Audit('catalogo.importar', 'tenant_product')
  @ApiBody({ schema: zodBodySchema(ImportCommitSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(ImportResultSchema) })
  commit(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(ImportCommitSchema)) body: z.infer<typeof ImportCommitSchema>) {
    return this.products.commit(ctx, body);
  }

  @Get(':id')
  @RequirePermission('catalogo.ver')
  @ApiOkResponse({ schema: zodBodySchema(TenantProductSchema) })
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.products.get(ctx, id);
  }

  @Post()
  @RequirePermission('catalogo.editar')
  @WebOnly()
  @Audit('catalogo.sku.crear', 'tenant_product')
  @ApiBody({ schema: zodBodySchema(CreateProductSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(TenantProductSchema) })
  create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateProductSchema)) body: z.infer<typeof CreateProductSchema>) {
    return this.products.create(ctx, body);
  }

  @Patch(':id')
  @RequirePermission('catalogo.editar')
  @WebOnly()
  @Audit('catalogo.sku.editar', 'tenant_product')
  @ApiBody({ schema: zodBodySchema(UpdateProductSchema) })
  @ApiOkResponse({ schema: zodBodySchema(TenantProductSchema) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateProductSchema)) body: z.infer<typeof UpdateProductSchema>) {
    return this.products.update(ctx, id, body);
  }

  @Delete(':id')
  @RequirePermission('catalogo.editar')
  @WebOnly()
  @Audit('catalogo.sku.archivar', 'tenant_product')
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  remove(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.products.archive(ctx, id);
  }
}
