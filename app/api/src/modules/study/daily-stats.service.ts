// Guarda las cifras de cada día. Recalcular un día lo sustituye: nunca lo duplica.
import { Injectable } from '@nestjs/common';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { DEFAULT_TZ, toDay, todayIn } from '../fx/exchange-rate.service.js';
import { loadOffers, loadTree, perItemCategories } from './study-data.js';
import { addDays, rowsFor, viewOn } from './study-figures.js';

/**
 * Días que se rehacen cada madrugada: los 30 de la tendencia y un margen. Así entran
 * los precios que llegan tarde y los emparejamientos corregidos. Lo anterior no cambia.
 */
export const REBUILD_DAYS = 35;

@Injectable()
export class DailyStatsService {
  constructor(private readonly db: TenantDb) {}

  /** Rehace los días cerrados: hasta ayer. El de hoy se calcula al consultarlo. */
  async rebuild(tenantId: string, now = new Date(), days = REBUILD_DAYS): Promise<{ days: number; rows: number }> {
    const today = todayIn(DEFAULT_TZ, now);
    const { offers, perItem } = await this.db.run(tenantId, async (tx) => {
      const tree = await loadTree(tx);
      return { offers: await loadOffers(tx, tree, { history: true }), perItem: perItemCategories(tree) };
    });
    let written = 0;
    // Una transacción por día: la escritura de una no retiene a las demás.
    for (let back = days; back >= 1; back--) {
      const on = addDays(today, -back);
      const day = toDay(on);
      const rows = rowsFor(viewOn(offers, on, today).counted, perItem);
      await this.db.run(tenantId, async (tx) => {
        await tx.marketDailyStat.deleteMany({ where: { tenantId, day } });
        // Si otro proceso rehace el mismo día a la vez, su fila vale igual.
        if (rows.length > 0) await tx.marketDailyStat.createMany({ data: rows.map((r) => ({ ...r, tenantId, day })), skipDuplicates: true });
      });
      written += rows.length;
    }
    return { days, rows: written };
  }

  /** ¿Se cerró ya el día de ayer? Al arrancar decide si hay que ponerse al día. */
  async isUpToDate(tenantId: string, now = new Date()): Promise<boolean> {
    const day = toDay(addDays(todayIn(DEFAULT_TZ, now), -1));
    return this.db.run(tenantId, async (tx) => (await tx.marketDailyStat.findFirst({ where: { tenantId, day }, select: { id: true } })) !== null);
  }
}
