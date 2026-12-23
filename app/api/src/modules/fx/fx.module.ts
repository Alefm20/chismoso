// Tasas de cambio. Exporta ExchangeRateService: el
// único punto de conversión para el resto de módulos.
import { Module } from '@nestjs/common';
import { ExchangeRateService } from './exchange-rate.service.js';
import { FxController } from './fx.controller.js';
import { FxService } from './fx.service.js';

@Module({
  controllers: [FxController],
  providers: [ExchangeRateService, FxService],
  exports: [ExchangeRateService],
})
export class FxModule {}
