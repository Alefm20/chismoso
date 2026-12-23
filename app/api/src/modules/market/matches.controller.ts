// Cargar los Excel de precios y emparejar ofertas con nuestros productos. Ver la cola:
// ofertas.ver. Lo demás: ofertas.editar y solo desde la web; el asistente propone.
import { Body, Controller, Get, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit, SkipAuditTx } from '../../core/audit/audit.interceptor.js';
import { RequirePermission, WebOnly } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';
import { MAX_IMPORT_BYTES, type UploadedXlsx } from '../catalog/products.service.js';
import { UploadErrorInterceptor } from '../catalog/upload-error.interceptor.js';
import { MarketImportService } from './market-import.service.js';
import {
  ManualMatchSchema, MarketImportCommitSchema, MarketImportFieldsSchema, MarketImportPreviewSchema, MarketImportResultSchema,
  MatchQueueQuerySchema, MatchQueueSchema, MatchSchema, SuggestResultSchema,
} from './market.schemas.js';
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

// Sin transacción única: leer el archivo tarda y la carga va por trozos. Audita el servicio.
@ApiTags('market')
@Controller('offers/import')
export class OfferImportController {
  constructor(private readonly imports: MarketImportService) {}

  @Post('preview')
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @SkipAuditTx()
  @UseInterceptors(UploadErrorInterceptor, FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1, fields: 2, fieldSize: 100 }, defParamCharset: 'utf8' }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary', description: 'Excel .xlsx, máximo 5 MB' },
        currency: { type: 'string', description: 'Moneda de los precios que no la dicen, para todo el archivo (USD, CUP…)' },
      },
    },
  })
  @ApiCreatedResponse({ schema: zodBodySchema(MarketImportPreviewSchema) })
  preview(@Ctx() ctx: RequestCtx, @UploadedFile() file: UploadedXlsx | undefined, @Body(new AppZodPipe(MarketImportFieldsSchema)) body: z.infer<typeof MarketImportFieldsSchema>) {
    return this.imports.preview(ctx, file, body.currency);
  }

  @Post('commit')
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @SkipAuditTx()
  @ApiBody({ schema: zodBodySchema(MarketImportCommitSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(MarketImportResultSchema) })
  commit(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(MarketImportCommitSchema)) body: z.infer<typeof MarketImportCommitSchema>) {
    return this.imports.commit(ctx, body);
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
