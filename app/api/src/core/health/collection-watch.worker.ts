import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationsService } from '../../modules/notifications/notifications.service.js';
import { TenantDb } from '../prisma/tenant-db.js';
import { collectionFreshness, STALE_AFTER_HOURS } from './collection-freshness.js';

// Solo en el proceso worker: avisa si una empresa lleva demasiado sin una recogida correcta.
@Injectable()
export class CollectionWatchWorker {
  private readonly logger = new Logger(CollectionWatchWorker.name);
  private running = false;

  constructor(
    private readonly db: TenantDb,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      for (const tenantId of await this.db.activeTenantIds()) await this.check(tenantId);
    } catch (err) {
      this.logger.error(`vigilancia de la recogida: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** El fallo de una empresa no detiene a las demás. */
  private async check(tenantId: string) {
    try {
      const { status, lastSuccessAt, incident } = await this.db.run(tenantId, (tx) => collectionFreshness(tx));
      if (status !== 'late') return;
      await this.notifications.notify({ tenantId, userId: null }, {
        kind: 'RUN_FAILED',
        severity: 'WARNING',
        title: `Más de ${STALE_AFTER_HOURS} horas sin una recogida correcta`,
        body: `${lastSuccessAt ? 'Los precios guardados pueden estar atrasados.' : 'Todavía no hay ninguna recogida correcta.'} Revisa los canales de recogida.`,
        link: '/collection',
        entityType: 'Collection',
        // La misma incidencia, un solo aviso; otra recogida correcta cambia la clave.
        dedupeKey: `collection-late:${incident}`,
      });
    } catch (err) {
      this.logger.error(`vigilancia de la recogida, empresa ${tenantId}: ${(err as Error).message}`);
    }
  }
}
