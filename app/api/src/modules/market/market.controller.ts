// Rutas de competencias, canales anotados a mano, ofertas y comparación.
// - Lectura: competidores.ver, canales.ver y ofertas.ver.
// - Contactos y vendedor: contactos.ver; cada lectura se audita (contactos.leer).
// - Escritura: competidores.editar y ofertas.editar. Reglas de confianza: empresa.editar.
// Todas las escrituras son @WebOnly: el asistente propone y una persona confirma.
import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit } from '../../core/audit/audit.interceptor.js';
import { RequirePermission, WebOnly } from '../../core/auth/decorators.js';
import { zodBodySchema, ZodApiQuery } from '../../core/common/zod-openapi.js';
import { AppZodPipe } from '../../core/common/zod-validation.pipe.js';
import { Ctx, type RequestCtx } from '../../core/context/request-context.js';
import { CompetitorsService } from './competitors.service.js';
import {
  ChannelSchema,
  CompetitorDetailSchema,
  CompetitorSchema,
  CompetitorsPageSchema,
  CompetitorsQuerySchema,
  ContactSavedSchema,
  ContactsSchema,
  CreateChannelSchema,
  CreateCompetitorSchema,
  CreateContactSchema,
  CreateOfferSchema,
  MarketRulesSchema,
  OfferDetailSchema,
  OfferUpdatedSchema,
  OffersPageSchema,
  OffersQuerySchema,
  OkSchema,
  ProductMarketSchema,
  SellerSchema,
  UpdateCompetitorSchema,
  UpdateContactSchema,
  UpdateMarketRulesSchema,
  UpdateOfferSchema,
} from './market.schemas.js';
import { MatchesService } from './matches.service.js';
import { OffersService } from './offers.service.js';

@ApiTags('market')
@Controller('competitors')
export class CompetitorsController {
  constructor(private readonly competitors: CompetitorsService) {}

  @Get()
  @RequirePermission('competidores.ver')
  @ZodApiQuery(CompetitorsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(CompetitorsPageSchema) })
  list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(CompetitorsQuerySchema)) q: z.infer<typeof CompetitorsQuerySchema>) {
    return this.competitors.list(ctx, q);
  }

  @Get(':id')
  @RequirePermission('competidores.ver')
  @ApiOkResponse({ schema: zodBodySchema(CompetitorDetailSchema) })
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.competitors.get(ctx, id);
  }

  @Post()
  @RequirePermission('competidores.editar')
  @WebOnly()
  @Audit('competidores.crear', 'competitor')
  @ApiBody({ schema: zodBodySchema(CreateCompetitorSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(CompetitorSchema) })
  create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateCompetitorSchema)) body: z.infer<typeof CreateCompetitorSchema>) {
    return this.competitors.create(ctx, body);
  }

  @Patch(':id')
  @RequirePermission('competidores.editar')
  @WebOnly()
  @Audit('competidores.editar', 'competitor')
  @ApiBody({ schema: zodBodySchema(UpdateCompetitorSchema) })
  @ApiOkResponse({ schema: zodBodySchema(CompetitorSchema) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateCompetitorSchema)) body: z.infer<typeof UpdateCompetitorSchema>) {
    return this.competitors.update(ctx, id, body);
  }

  @Delete(':id')
  @RequirePermission('competidores.editar')
  @WebOnly()
  @Audit('competidores.archivar', 'competitor')
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  archive(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.competitors.archive(ctx, id);
  }

  @Get(':id/contacts')
  @RequirePermission('contactos.ver')
  @ApiOkResponse({ schema: zodBodySchema(ContactsSchema) })
  contacts(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.competitors.readContacts(ctx, id);
  }

  @Post(':id/contacts')
  @RequirePermission('competidores.editar')
  @WebOnly()
  @Audit('competidores.contacto.crear', 'competitor')
  @ApiBody({ schema: zodBodySchema(CreateContactSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(ContactSavedSchema) })
  createContact(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(CreateContactSchema)) body: z.infer<typeof CreateContactSchema>) {
    return this.competitors.createContact(ctx, id, body);
  }

  @Patch(':id/contacts/:contactId')
  @RequirePermission('competidores.editar')
  @WebOnly()
  @Audit('competidores.contacto.editar', 'competitor')
  @ApiBody({ schema: zodBodySchema(UpdateContactSchema) })
  @ApiOkResponse({ schema: zodBodySchema(ContactSavedSchema) })
  updateContact(
    @Ctx() ctx: RequestCtx,
    @Param('id') id: string,
    @Param('contactId') contactId: string,
    @Body(new AppZodPipe(UpdateContactSchema)) body: z.infer<typeof UpdateContactSchema>,
  ) {
    return this.competitors.updateContact(ctx, id, contactId, body);
  }

  @Delete(':id/contacts/:contactId')
  @RequirePermission('competidores.editar')
  @WebOnly()
  @Audit('competidores.contacto.archivar', 'competitor')
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  archiveContact(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Param('contactId') contactId: string) {
    return this.competitors.archiveContact(ctx, id, contactId);
  }
}

// Aquí solo se crean canales MANUAL o IMPORTACION, para dar fuente a lo que se anota:
// por eso basta ofertas.editar. Los que se leen solos son del módulo de recogida
// (canales.gestionar), que atiende también GET /channels.
@ApiTags('market')
@Controller('channels')
export class ChannelsController {
  constructor(private readonly offers: OffersService) {}

  @Post()
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @Audit('canales.crear', 'source_channel')
  @ApiBody({ schema: zodBodySchema(CreateChannelSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(ChannelSchema) })
  create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateChannelSchema)) body: z.infer<typeof CreateChannelSchema>) {
    return this.offers.createChannel(ctx, body);
  }
}

@ApiTags('market')
@Controller('offers')
export class OffersController {
  constructor(
    private readonly offers: OffersService,
    private readonly matches: MatchesService,
  ) {}

  @Get()
  @RequirePermission('ofertas.ver')
  @ZodApiQuery(OffersQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(OffersPageSchema) })
  list(@Ctx() ctx: RequestCtx, @Query(new AppZodPipe(OffersQuerySchema)) q: z.infer<typeof OffersQuerySchema>) {
    return this.offers.list(ctx, q);
  }

  @Get('rules')
  @RequirePermission('ofertas.ver')
  @ApiOkResponse({ schema: zodBodySchema(MarketRulesSchema) })
  rules(@Ctx() ctx: RequestCtx) {
    return this.offers.getRules(ctx);
  }

  @Put('rules')
  @RequirePermission('empresa.editar')
  @WebOnly()
  @Audit('ofertas.reglas.editar', 'tenant')
  @ApiBody({ schema: zodBodySchema(UpdateMarketRulesSchema) })
  @ApiOkResponse({ schema: zodBodySchema(MarketRulesSchema) })
  updateRules(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(UpdateMarketRulesSchema)) body: z.infer<typeof UpdateMarketRulesSchema>) {
    return this.offers.updateRules(ctx, body);
  }

  @Get(':id')
  @RequirePermission('ofertas.ver')
  @ApiOkResponse({ schema: zodBodySchema(OfferDetailSchema) })
  get(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.offers.get(ctx, id);
  }

  @Get(':id/seller')
  @RequirePermission('contactos.ver')
  @ApiOkResponse({ schema: zodBodySchema(SellerSchema) })
  seller(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.offers.readSeller(ctx, id);
  }

  @Post()
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @Audit('ofertas.crear', 'offer')
  @ApiBody({ schema: zodBodySchema(CreateOfferSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(OfferDetailSchema) })
  async create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateOfferSchema)) body: z.infer<typeof CreateOfferSchema>) {
    const { id } = await this.offers.create(ctx, body);
    await this.matches.suggestForNew(ctx, id);
    return this.offers.get(ctx, id);
  }

  @Patch(':id')
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @Audit('ofertas.editar', 'offer')
  @ApiBody({ schema: zodBodySchema(UpdateOfferSchema) })
  @ApiOkResponse({ schema: zodBodySchema(OfferUpdatedSchema) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateOfferSchema)) body: z.infer<typeof UpdateOfferSchema>) {
    return this.offers.update(ctx, id, body);
  }

  @Delete(':id')
  @RequirePermission('ofertas.editar')
  @WebOnly()
  @Audit('ofertas.archivar', 'offer')
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  archive(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.offers.archive(ctx, id);
  }
}

@ApiTags('market')
@Controller('products')
export class ProductMarketController {
  constructor(private readonly offers: OffersService) {}

  @Get(':masterId/market')
  @RequirePermission('ofertas.ver')
  @ApiOkResponse({ schema: zodBodySchema(ProductMarketSchema) })
  market(@Ctx() ctx: RequestCtx, @Param('masterId') masterId: string) {
    return this.offers.productMarket(ctx, masterId);
  }
}
