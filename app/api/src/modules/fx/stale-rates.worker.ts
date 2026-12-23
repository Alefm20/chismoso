import { Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { syncRateNotices } from './stale-rates.js';

// Solo en el proceso worker: avisa de las tasas antiguas y retira el aviso de las renovadas.
@Injectable()
export class StaleRatesWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(StaleRatesWorker.name);

  constructor(private readonly db: TenantDb) {}

  onApplicationBootstrap() {
    void this.tick();
  }

  @Cron(CronExpression.EVERY_HOUR)
  hourly() {
    return this.tick();
  }

  async tick(now = new Date()): Promise<void> {
    try {
      for (const tenantId of await this.db.activeTenantIds()) {
        // El fallo de una empresa no detiene a las demás.
        await this.db.run(tenantId, (tx) => syncRateNotices(tx, tenantId, now)).catch((err: Error) => this.logger.error(`tasas antiguas de la empresa ${tenantId}: ${err.name}`));
      }
    } catch (err) {
      this.logger.error(`tasas antiguas: ${(err as Error).name}`);
    }
  }
}

@Module({ providers: [StaleRatesWorker] })
export class FxWorkerModule {}
