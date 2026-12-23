import { Module, type Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { FxModule } from '../fx/fx.module.js';
import { OwnProductsService } from './own-products.service.js';
import { STORE_GATEWAY, STORE_SETTINGS, readStoreSetup } from './store.settings.js';
import { StoreController } from './store.controller.js';
import { StoreProductsService } from './store-products.service.js';
import { StoreSyncService } from './store-sync.service.js';
import { StoreSyncWorker } from './store-sync.worker.js';
import { createTioDominClient } from './tiodomin.client.js';
import { createTioDominGateway } from './tiodomin.gateway.js';

const setup = (config: ConfigService) => readStoreSetup((key) => config.get<string>(key));

const settings: Provider = {
  provide: STORE_SETTINGS,
  inject: [ConfigService],
  useFactory: (config: ConfigService) => setup(config).settings,
};

// API: estado, petición de lecturas, productos y uniones. No llama a la tienda.
@Module({
  imports: [SystemSettingsModule, FxModule],
  controllers: [StoreController],
  providers: [settings, OwnProductsService, StoreSyncService, StoreProductsService],
  exports: [StoreSyncService, StoreProductsService],
})
export class StoreModule {}

// Trabajador: el único proceso con cliente de la tienda, y con uno solo (guarda la
// sesión, la pausa entre peticiones y el bloqueo tras un login rechazado). Null
// sin configurar.
@Module({
  imports: [SystemSettingsModule, FxModule],
  providers: [
    settings,
    {
      provide: STORE_GATEWAY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const tiodomin = setup(config).config;
        return tiodomin && createTioDominGateway(createTioDominClient(tiodomin), { currency: tiodomin.currency });
      },
    },
    OwnProductsService,
    StoreSyncService,
    StoreSyncWorker,
  ],
})
export class StoreWorkerModule {}
