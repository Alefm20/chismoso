// Competencias con contactos cifrados, ofertas con historial de precios y
// comparación por producto. OfferPriceService es el único que escribe el historial.
import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { FxModule } from '../fx/fx.module.js';
import { CompetitorsService } from './competitors.service.js';
import { ContactCipher } from './contact-cipher.js';
import { ChannelsController, CompetitorsController, OffersController, ProductMarketController } from './market.controller.js';
import { OfferPriceService } from './offer-price.service.js';
import { MarketImportService, MarketPreviewStore } from './market-import.service.js';
import { MatchesController, OfferImportController, OfferMatchController } from './matches.controller.js';
import { MatchesService } from './matches.service.js';
import { OffersService } from './offers.service.js';

@Module({
  imports: [CatalogModule, FxModule],
  controllers: [CompetitorsController, ChannelsController, OffersController, OfferImportController, OfferMatchController, MatchesController, ProductMarketController],
  providers: [ContactCipher, CompetitorsService, OffersService, OfferPriceService, MatchesService, MarketImportService, { provide: MarketPreviewStore, useFactory: () => new MarketPreviewStore() }],
  exports: [CompetitorsService, OffersService, OfferPriceService, ContactCipher, MatchesService, MarketImportService],
})
export class MarketModule {}
