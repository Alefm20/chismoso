// Solo lo que necesita la carga por orden: ni AppModule ni WorkerModule, que arrancan
// trabajos (habría dos procesos leyendo a la vez).
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuditModule } from './core/audit/audit.module.js';
import { PrismaModule } from './core/prisma/prisma.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { MarketModule } from './modules/market/market.module.js';
import { MarketSeedService } from './modules/market/market-seed.service.js';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, AuditModule, CatalogModule, MarketModule],
  providers: [MarketSeedService],
})
export class SeedMarketModule {}
