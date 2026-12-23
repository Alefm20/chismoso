// Solo en el proceso trabajador: cada madrugada rehace las cifras del estudio, haya
// habido recogida o no.
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { DEFAULT_TZ } from '../fx/exchange-rate.service.js';
import { DailyStatsService } from './daily-stats.service.js';

const NAME = 'daily_stats';

@Injectable()
export class DailyStatsWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DailyStatsWorker.name);
  private busy: Promise<void> | null = null;
  private closing = false;

  constructor(
    private readonly stats: DailyStatsService,
    private readonly db: TenantDb,
    private readonly system: SystemSettingsService,
  ) {}

  /** Si estuvo apagado de madrugada, se pone al día sin retrasar el arranque. */
  onApplicationBootstrap() {
    void this.tick(new Date(), true);
  }

  @Cron('0 30 3 * * *', { timeZone: DEFAULT_TZ })
  async nightly() {
    await this.tick();
  }

  /** Al cerrar termina la empresa en curso y no empieza otra. */
  async onModuleDestroy() {
    this.closing = true;
    await this.busy;
  }

  async tick(now = new Date(), onlyMissing = false): Promise<void> {
    if (this.busy) return;
    this.busy = this.run(now, onlyMissing);
    try {
      await this.busy;
    } finally {
      this.busy = null;
    }
  }

  private async run(now: Date, onlyMissing: boolean) {
    try {
      for (const tenantId of await this.db.activeTenantIds()) {
        if (this.closing) return;
        // El fallo de una empresa no detiene a las demás.
        try {
          if (onlyMissing && (await this.stats.isUpToDate(tenantId, now))) continue;
          if (await this.system.pausedByKillSwitch(tenantId, NAME)) continue;
          await this.stats.rebuild(tenantId, now);
        } catch (err) {
          this.logger.error(`estudio de la empresa ${tenantId}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      this.logger.error(`estudio: ${(err as Error).message}`);
    }
  }
}
