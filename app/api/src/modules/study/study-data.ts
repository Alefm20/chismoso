// Ofertas de la empresa listas para las fórmulas: producto confirmado, categoría,
// medida y vendedor. El hash del teléfono solo agrupa: no sale de aquí.
import { notFound } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { DEFAULT_TZ, fromDay, todayIn } from '../fx/exchange-rate.service.js';
import { measureOf, PER_ITEM, unitOfCategory } from './comparable-unit.js';
import type { StudyOffer } from './study-figures.js';

export type MarketRef = { id: string; key: string; name: string };
export type CategoryRef = { id: string; name: string; path: string; unit: string; market: MarketRef };
export type Tree = { markets: MarketRef[]; categories: Map<string, CategoryRef> };
export type Scope = { market: MarketRef | null; category: CategoryRef | null; categoryIds: string[] | null };

export async function loadTree(tx: TenantTx): Promise<Tree> {
  const markets = await tx.market.findMany({ orderBy: { name: 'asc' }, include: { categories: true } });
  const refs = markets.map((m) => ({ id: m.id, key: m.key, name: m.name }));
  const categories = markets.flatMap((m, i) => m.categories.map((c): [string, CategoryRef] => [c.id, { id: c.id, name: c.name, path: c.path, unit: unitOfCategory(c.path, m.comparableUnit), market: refs[i] }]));
  return { markets: refs, categories: new Map(categories) };
}

/** Categorías cuyo precio por medida no se puede resumir entre productos. */
export const perItemCategories = (tree: Tree): ReadonlySet<string> => new Set([...tree.categories.values()].filter((c) => c.unit === PER_ITEM).map((c) => c.id));

/** Mercado y categoría pedidos; la categoría incluye las que cuelgan de ella. */
export function scopeOf(tree: Tree, filter: { market?: string; category?: string }): Scope {
  let market: MarketRef | null = null;
  let category: CategoryRef | null = null;
  if (filter.category) {
    assertUuid(filter.category);
    category = tree.categories.get(filter.category) ?? null;
    if (!category) throw notFound('Categoría no encontrada');
    market = category.market;
  }
  if (filter.market) {
    const asked = tree.markets.find((m) => m.key === filter.market);
    if (!asked) throw notFound('Mercado no encontrado');
    if (market && market.id !== asked.id) throw notFound('Esa categoría no es de ese mercado');
    market = asked;
  }
  if (!market) return { market, category, categoryIds: null };
  const inside = [...tree.categories.values()].filter((c) => (category ? c.path === category.path || c.path.startsWith(`${category.path}/`) : c.market.id === market!.id));
  return { market, category, categoryIds: inside.map((c) => c.id) };
}

const confirmed = { status: 'CONFIRMADO' } as const;

export const offersWhere = (categoryIds: string[] | null, masterId?: string) => ({
  archivedAt: null,
  ...(masterId ? { matches: { some: { ...confirmed, masterProductId: masterId } } } : {}),
  ...(categoryIds
    ? { OR: [{ matches: { some: { ...confirmed, masterProduct: { categoryId: { in: categoryIds } } } } }, { categoryId: { in: categoryIds }, matches: { none: confirmed } }] }
    : {}),
});

/** `history`: hace falta para mirar días pasados. */
export async function loadOffers(tx: TenantTx, tree: Tree, opts: { categoryIds?: string[] | null; masterId?: string; history?: boolean } = {}): Promise<StudyOffer[]> {
  const where = { ...offersWhere(opts.categoryIds ?? null, opts.masterId), kind: 'OFERTA' as const };
  const rows = await tx.offer.findMany({
    where,
    select: {
      id: true, competitorId: true, channelId: true, categoryId: true, phoneHash: true, confidence: true, available: true,
      firstSeenAt: true, lastSeenAt: true, currentPrice: true, currentPriceUsd: true,
      // La última fila es siempre la del precio vigente.
      priceHistory: { orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 1, select: { rateSeries: true, rateDate: true } },
      matches: { where: confirmed, take: 1, select: { masterProduct: { select: { id: true, categoryId: true, attributes: true, comparableQty: true, category: { select: { path: true, market: { select: { comparableUnit: true } } } } } } } },
    },
  });
  const history = new Map<string, StudyOffer['history']>();
  if (opts.history) {
    const found = await tx.offerPriceHistory.findMany({ where: { offer: where }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], select: { offerId: true, date: true, amountUsd: true } });
    for (const h of found) history.set(h.offerId, [...(history.get(h.offerId) ?? []), { day: fromDay(h.date), usd: h.amountUsd }]);
  }
  return rows.map((o) => {
    const master = o.matches[0]?.masterProduct ?? null;
    const last = o.priceHistory[0];
    const categoryId = master?.categoryId ?? o.categoryId;
    return {
      id: o.id,
      // El mismo criterio que la comparación de un producto: competencia, teléfono u oferta.
      sellerKey: o.competitorId ?? (o.phoneHash ? `tel:${o.phoneHash}` : o.id),
      competitorId: o.competitorId,
      channelId: o.channelId,
      marketId: categoryId ? (tree.categories.get(categoryId)?.market.id ?? null) : null,
      categoryId,
      masterId: master?.id ?? null,
      qty: master ? measureOf(master, master.category, master.category.market.comparableUnit).qty : null,
      dubious: o.confidence === 'DUDOSO',
      available: o.available,
      firstSeenOn: todayIn(DEFAULT_TZ, o.firstSeenAt),
      lastSeenOn: todayIn(DEFAULT_TZ, o.lastSeenAt),
      price: o.currentPrice,
      priceUsd: o.currentPriceUsd,
      rate: last?.rateSeries && last.rateDate ? { series: last.rateSeries, day: fromDay(last.rateDate) } : null,
      history: history.get(o.id) ?? [],
    };
  });
}
