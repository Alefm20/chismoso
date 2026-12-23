// Lo que dice la tienda de un producto nuestro: si sigue allí y si hay existencias. Sale
// de lo ya guardado; no llama a la tienda.
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { fromDay } from '../fx/exchange-rate.service.js';
import { DOUBTFUL_STOCK_WARNINGS } from './store-snapshot.js';

export type Presence = 'VISIBLE' | 'OCULTO' | 'SIN_CONFIRMAR' | 'RETIRADO';
export type StoreStock = { state: 'HAY' | 'NO_HAY' | 'SIN_CONFIRMAR'; quantity: string | null };
export type StoreSide = { presence: Presence; day: string | null; stock: StoreStock };

/** Cuándo empezaron la última lectura terminada y la última con catálogo completo. */
export interface Reads {
  last: Date | null;
  complete: Date | null;
}

export async function readsOf(tx: TenantTx, connectionId: string): Promise<Reads> {
  const latest = (where: { catalogState?: 'COMPLETA' }) =>
    tx.storeSyncRun.findFirst({ where: { connectionId, status: 'COMPLETADA', ...where }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } });
  return { last: (await latest({}))?.startedAt ?? null, complete: (await latest({ catalogState: 'COMPLETA' }))?.startedAt ?? null };
}

export function presenceOf(p: { externalId: string; hiddenAt: Date | null; lastSeenAt: Date }, reads: Reads): Presence {
  if (p.hiddenAt) return 'OCULTO';
  if (!reads.last || p.lastSeenAt >= reads.last) return 'VISIBLE';
  const isCombo = p.externalId.startsWith('combo:');
  return !isCombo && reads.complete && p.lastSeenAt < reads.complete ? 'RETIRADO' : 'SIN_CONFIRMAR';
}

const UNKNOWN: StoreStock = { state: 'SIN_CONFIRMAR', quantity: null };

/** Lo que dice una foto. Un 0 dudoso o unas existencias de antes no se dan por buenas. */
export function stockOf(photo: { stock: { toFixed(digits: number): string } | null; available: boolean | null; warnings: string[] } | undefined): StoreStock {
  if (!photo || photo.warnings.some((w) => DOUBTFUL_STOCK_WARNINGS.includes(w))) return UNKNOWN;
  if (photo.stock !== null) return { state: Number(photo.stock) > 0 ? 'HAY' : 'NO_HAY', quantity: photo.stock.toFixed(4) };
  return photo.available === null ? UNKNOWN : { state: photo.available ? 'HAY' : 'NO_HAY', quantity: null };
}

const PRESENCE_ORDER: Presence[] = ['VISIBLE', 'SIN_CONFIRMAR', 'OCULTO', 'RETIRADO'];

/** Por producto nuestro; los que no están unidos a la tienda no salen. */
export async function storeSides(tx: TenantTx, productIds: string[]): Promise<Map<string, StoreSide>> {
  const rows = await tx.storeProduct.findMany({
    where: { tenantProductId: { in: productIds } },
    select: {
      tenantProductId: true, connectionId: true, externalId: true, hiddenAt: true, lastSeenAt: true,
      snapshots: { orderBy: { day: 'desc' }, take: 1, select: { day: true, stock: true, available: true, warnings: true } },
    },
  });
  const reads = new Map<string, Reads>();
  for (const { connectionId } of rows) if (!reads.has(connectionId)) reads.set(connectionId, await readsOf(tx, connectionId));
  const byProduct = new Map<string, StoreSide[]>();
  for (const { snapshots: [photo], ...row } of rows) {
    const presence = presenceOf(row, reads.get(row.connectionId)!);
    // De lo que ya no está, la última foto no dice si hay ahora.
    const side = { presence, day: photo ? fromDay(photo.day) : null, stock: presence === 'RETIRADO' ? UNKNOWN : stockOf(photo) };
    byProduct.set(row.tenantProductId!, [...(byProduct.get(row.tenantProductId!) ?? []), side]);
  }
  return new Map([...byProduct].map(([id, sides]) => [id, joined(sides)]));
}

/** Varios artículos de la tienda para un producto nuestro: se dice si hay, pero no se suman. */
function joined(sides: StoreSide[]): StoreSide {
  if (sides.length === 1) return sides[0];
  const has = (state: StoreStock['state']) => sides.some((s) => s.stock.state === state);
  return {
    presence: PRESENCE_ORDER.find((p) => sides.some((s) => s.presence === p))!,
    day: sides.map((s) => s.day).reduce((a, b) => (a !== null && (b === null || a > b) ? a : b)),
    stock: { state: has('HAY') ? 'HAY' : has('SIN_CONFIRMAR') ? 'SIN_CONFIRMAR' : 'NO_HAY', quantity: null },
  };
}
