// Catálogo: mercados, categorías, productos maestros, productos propios e
// importación de Excel.
import { Module } from '@nestjs/common';
import { CategoriesController, MarketsController, MasterProductsController, ProductsController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { ImportPreviewStore, ProductsService } from './products.service.js';

@Module({
  controllers: [MarketsController, CategoriesController, MasterProductsController, ProductsController],
  providers: [CatalogService, ProductsService, { provide: ImportPreviewStore, useValue: new ImportPreviewStore() }],
  exports: [CatalogService, ProductsService],
})
export class CatalogModule {}
