// Tasas que se han quedado antiguas: series que la empresa usa para algo y cuya última
// tasa USD→CUP tiene más de STALE_RATE_DAYS días, la misma que enseña la pantalla de Tasas
// y con el mismo límite (STALE_DAYS en app/web/src/lib/fx/rates.ts). Una serie sin ninguna
// tasa no cuenta aquí: la pantalla ya lo dice aparte.
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { DEFAULT_TZ, fromDay, toDay, todayIn } from './exchange-rate.service.js';

export const STALE_RATE_DAYS = 3;
const DAY_MS = 86_400_000;
const USAGE_LABEL = { IMPORTACION: 'Importación', VENTAS: 'Ventas', MERCADO: 'Mercado' } as const;

export type StaleRate = { seriesId: string; name: string; usages: string[]; lastDate: string; days: number };

export async function staleRates(tx: TenantTx, tenantId: string, now = new Date()): Promise<StaleRate[]> {
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } });
  const today = toDay(todayIn(tenant?.timezone || DEFAULT_TZ, now));
  const used = await tx.tenantRateUsage.findMany({
    where: { tenantId, archivedAt: null, series: { archivedAt: null } },
    orderBy: { usage: 'asc' },
    select: { usage: true, series: { select: { id: true, name: true } } },
  });
  const series = new Map<string, { name: string; usages: string[] }>();
  for (const { usage, series: s } of used) series.set(s.id, { name: s.name, usages: [...(series.get(s.id)?.usages ?? []), USAGE_LABEL[usage]] });
  const stale: StaleRate[] = [];
  for (const [seriesId, s] of series) {
    const last = await tx.exchangeRate.findFirst({
      where: { seriesId, from: 'USD', to: 'CUP', archivedAt: null, date: { lte: today } },
      orderBy: { date: 'desc' },
      select: { date: true },
    });
    const days = last ? Math.round((today.getTime() - last.date.getTime()) / DAY_MS) : 0;
    if (last && days > STALE_RATE_DAYS) stale.push({ seriesId, ...s, lastDate: fromDay(last.date), days });
  }
  return stale;
}

const ENTITY = 'exchange_rate_series';

/**
 * Un aviso por serie y última tasa: revisarlo cada hora no lo repite. Con una tasa nueva,
 * o si la serie deja de usarse, el aviso queda leído para todos.
 */
export async function syncRateNotices(tx: TenantTx, tenantId: string, now = new Date()): Promise<void> {
  const notices = (await staleRates(tx, tenantId, now)).map((s) => ({ ...s, dedupeKey: `rate-stale:${s.seriesId}:${s.lastDate}` }));
  await tx.notification.updateMany({
    where: { tenantId, entityType: ENTITY, readAt: null, dedupeKey: { startsWith: 'rate-stale:', notIn: notices.map((n) => n.dedupeKey) } },
    data: { readAt: now },
  });
  if (notices.length === 0) return;
  await tx.notification.createMany({
    data: notices.map(({ dedupeKey, seriesId, name, usages, lastDate }) => ({
      tenantId, dedupeKey, kind: 'RUN_FAILED' as const, severity: 'WARNING' as const,
      title: `La tasa de «${name}» está antigua`,
      body: `La última es del ${lastDate} y se sigue usando para ${usages.join(', ')}. Registra una nueva si ya no vale.`,
      link: '/rates', entityType: ENTITY, entityId: seriesId,
    })),
    skipDuplicates: true,
  });
}
