// Consultas del estudio de mercado. Lo de hoy se calcula al momento con las ofertas
// vigentes; los días pasados salen de lo guardado cada madrugada.
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { type RequestCtx, tenantOf } from '../../core/context/request-context.js';
import { notFound } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { DEFAULT_TZ, fromDay, toDay, todayIn } from '../fx/exchange-rate.service.js';
import { type Dec, PER_ITEM } from './comparable-unit.js';
import { loadOffers, loadTree, offersWhere, scopeOf, type CategoryRef, type MarketRef, type Scope, type Tree } from './study-data.js';
import {
  addDays, diffPct, directionOf, groupBy, IN_LINE_PCT, MIN_OFFERS, percent, positionOf, rangeOf, ratesOf, sellersOf, STABLE_PCT, unitPrices, unitText, usdText, viewOn,
  type Counted, type DayView, type Status,
} from './study-figures.js';
import type { MostOfferedQuerySchema, OverviewQuerySchema, ShareQuerySchema, TrendsQuerySchema } from './study.schemas.js';

const D = Prisma.Decimal;
/** Si el día exacto no se guardó, vale uno de los anteriores, hasta estos. */
const SLACK_DAYS = 3;
const SERIES_DAYS = 30;

const marketRef = (m: MarketRef) => ({ key: m.key, name: m.name });
const categoryRef = (c: CategoryRef) => ({ id: c.id, name: c.name, path: c.path });
/** Para buscar sin que importen acentos ni mayúsculas. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const distinct = (offers: readonly Counted[], key: (o: Counted) => string | null) => groupBy(offers, key).size;
const seen = (offers: readonly Counted[]) => {
  const days = offers.map((o) => o.lastSeenOn).sort();
  return { from: days[0] ?? null, to: days.at(-1) ?? null };
};

function productFigures(offers: readonly Counted[], unit: string) {
  const { status, min, median, max } = rangeOf(offers.map((o) => o.usd));
  const measured = rangeOf(unitPrices(offers), 6);
  return { offers: offers.length, sellers: sellersOf(offers), status, min, median, max, unit, minUnit: measured.min, medianUnit: measured.median, maxUnit: measured.max, rates: ratesOf(offers), ...seen(offers) };
}

type Point = { day: string; offers: number; status: Status; median: string | null; medianUnit: string | null };

/** Mediana de hoy frente a la de hace `back` días. */
export function changeFrom(current: { status: Status; median: string | null }, series: readonly Point[], today: string, back: number) {
  const target = addDays(today, -back);
  const before = series.filter((p) => p.day <= target && p.day >= addDays(target, -SLACK_DAYS)).at(-1);
  const base = { day: before?.day ?? null, offers: before?.offers ?? 0, median: before?.median ?? null };
  const pct = current.median !== null && base.median !== null ? diffPct(current.median, base.median) : null;
  if (pct === null) return { status: 'DATOS_INSUFICIENTES' as const, ...base, pct, direction: null };
  return { status: 'OK' as const, ...base, pct, direction: directionOf(pct) };
}

type Loaded = { tx: TenantTx; tree: Tree; scope: Scope; view: DayView; today: string };

@Injectable()
export class StudyQueries {
  constructor(private readonly db: TenantDb) {}

  private open<T>(ctx: RequestCtx, filter: { market?: string; category?: string; productId?: string }, fn: (l: Loaded) => Promise<T>): Promise<T> {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const today = todayIn(DEFAULT_TZ);
      const tree = await loadTree(tx);
      const scope = scopeOf(tree, filter);
      const offers = await loadOffers(tx, tree, { categoryIds: scope.categoryIds, masterId: filter.productId });
      return fn({ tx, tree, scope, today, view: viewOn(offers, today, today) });
    });
  }

  private asked({ scope, today }: Loaded) {
    return { basis: 'OFERTADO' as const, day: today, minOffers: MIN_OFFERS, market: scope.market && marketRef(scope.market), category: scope.category && categoryRef(scope.category) };
  }

  private async excluded({ tx, scope, view }: Loaded, masterId?: string) {
    const by = (reason: string) => view.excluded.filter((e) => e.reason === reason).length;
    const requests = await tx.offer.count({ where: { ...offersWhere(scope.categoryIds, masterId), kind: 'SOLICITUD' } });
    return { dubious: by('DUDOSA'), unavailable: by('AGOTADA'), withoutPrice: by('SIN_PRECIO'), withoutUsd: by('SIN_USD'), requests };
  }

  private async products(tx: TenantTx, tree: Tree, ids: string[]) {
    const rows = await tx.masterProduct.findMany({ where: { id: { in: ids } }, select: { id: true, brand: true, model: true, categoryId: true } });
    return new Map(
      rows.map((p) => {
        const c = tree.categories.get(p.categoryId)!;
        return [p.id, { unit: c.unit, ref: { id: p.id, brand: p.brand, model: p.model, market: marketRef(c.market), category: categoryRef(c) } }];
      }),
    );
  }

  /** Productos con más ofertas primero; a igualdad, con más vendedores. */
  private ranked(view: DayView) {
    return [...groupBy(view.counted, (o) => o.masterId)].sort(([a, x], [b, y]) => y.length - x.length || sellersOf(y) - sellersOf(x) || a.localeCompare(b));
  }

  overview(ctx: RequestCtx, q: z.infer<typeof OverviewQuerySchema>) {
    return this.open(ctx, q, async (l) => {
      const { tx, tree, view } = l;
      const { counted } = view;
      const byChannel = groupBy(counted, (o) => o.channelId);
      const channels = await tx.sourceChannel.findMany({ where: { id: { in: [...byChannel.keys()] } }, select: { id: true, name: true, type: true } });
      const saved = await tx.marketDailyStat.aggregate({ _min: { day: true }, _max: { day: true } });
      const byMarket = groupBy(counted, (o) => o.marketId);
      const byCategory = groupBy(counted, (o) => o.categoryId);
      return {
        ...this.asked(l),
        offers: counted.length,
        sellers: sellersOf(counted),
        competitors: distinct(counted, (o) => o.competitorId),
        products: distinct(counted, (o) => o.masterId),
        withoutProduct: counted.filter((o) => !o.masterId).length,
        withoutCategory: counted.filter((o) => !o.marketId).length,
        ...seen(counted),
        rates: ratesOf(counted),
        excluded: await this.excluded(l),
        sources: channels
          .map((c) => ({ id: c.id, name: c.name, type: c.type as string, offers: byChannel.get(c.id)!.length, lastSeenOn: seen(byChannel.get(c.id)!).to! }))
          .sort((a, b) => b.offers - a.offers || a.name.localeCompare(b.name)),
        markets: tree.markets
          .filter((m) => byMarket.has(m.id))
          .map((m) => {
            const list = byMarket.get(m.id)!;
            return { ...marketRef(m), offers: list.length, sellers: sellersOf(list), products: distinct(list, (o) => o.masterId), pct: percent(list.length, counted.length) };
          })
          .sort((a, b) => b.offers - a.offers),
        categories: [...byCategory]
          .map(([id, list]) => {
            const c = tree.categories.get(id)!;
            const comparable = c.unit !== PER_ITEM;
            const prices = unitPrices(list);
            const range = rangeOf(comparable ? prices : [], 6);
            return {
              ...categoryRef(c), market: marketRef(c.market), offers: list.length, sellers: sellersOf(list), products: distinct(list, (o) => o.masterId),
              status: range.status, measuredOffers: prices.length, unit: c.unit, minUnit: range.min, medianUnit: range.median, maxUnit: range.max, comparable,
            };
          })
          .sort((a, b) => b.offers - a.offers || a.path.localeCompare(b.path)),
        historyFrom: saved._min.day ? fromDay(saved._min.day) : null,
        historyTo: saved._max.day ? fromDay(saved._max.day) : null,
      };
    });
  }

  mostOffered(ctx: RequestCtx, q: z.infer<typeof MostOfferedQuerySchema>) {
    return this.open(ctx, q, async (l) => {
      const { counted } = l.view;
      const all = this.ranked(l.view).map(([id, list], i) => ({ id, list, rank: i + 1 }));
      const words = plain(q.q ?? '').split(/\s+/).filter(Boolean);
      const products = await this.products(l.tx, l.tree, (words.length > 0 ? all : all.slice(0, q.limit)).map((p) => p.id));
      const matches = (id: string) => {
        const { brand, model } = products.get(id)!.ref;
        const name = plain(`${brand} ${model}`);
        return words.every((w) => name.includes(w));
      };
      const ranked = words.length > 0 ? all.filter((p) => matches(p.id)) : all;
      return {
        ...this.asked(l),
        offers: counted.length,
        withoutProduct: counted.filter((o) => !o.masterId).length,
        excluded: await this.excluded(l),
        total: ranked.length,
        items: ranked.slice(0, q.limit).map(({ id, list, rank }) => {
          const p = products.get(id)!;
          return { rank, product: p.ref, pct: percent(list.length, counted.length), ...productFigures(list, p.unit) };
        }),
      };
    });
  }

  trends(ctx: RequestCtx, q: z.infer<typeof TrendsQuerySchema>) {
    return this.open(ctx, q, async (l) => {
      const { tx, today } = l;
      const ranked = this.ranked(l.view);
      // Un producto pedido sale aunque hoy no tenga ofertas: puede tener historia.
      if (q.productId && ranked.length === 0) ranked.push([q.productId, []]);
      const page = ranked.slice(0, q.limit);
      const ids = page.map(([id]) => id);
      const products = await this.products(tx, l.tree, ids);
      if (q.productId && !products.has(q.productId)) throw notFound('Producto maestro no encontrado');
      const saved = await tx.marketDailyStat.findMany({
        where: { masterProductId: { in: ids }, competitorId: null, day: { gte: toDay(addDays(today, -SERIES_DAYS - SLACK_DAYS)), lt: toDay(today) } },
        orderBy: { day: 'asc' },
        select: { masterProductId: true, day: true, offers: true, medianUsd: true, medianUnitUsd: true },
      });
      const history = groupBy(saved, (s) => s.masterProductId);
      return {
        ...this.asked(l),
        stablePct: STABLE_PCT,
        excluded: await this.excluded(l, q.productId),
        total: ranked.length,
        items: page.map(([id, list]) => {
          const p = products.get(id)!;
          const figures = productFigures(list, p.unit);
          const past = (history.get(id) ?? []).map((s): Point => ({
            day: fromDay(s.day), offers: s.offers, status: s.medianUsd === null ? 'DATOS_INSUFICIENTES' : 'OK', median: usdText(s.medianUsd), medianUnit: unitText(s.medianUnitUsd),
          }));
          return {
            product: p.ref,
            ...figures,
            change7: changeFrom(figures, past, today, 7),
            change30: changeFrom(figures, past, today, 30),
            series: [...past.filter((s) => s.day >= addDays(today, -SERIES_DAYS)), { day: today, offers: figures.offers, status: figures.status, median: figures.median, medianUnit: figures.medianUnit }],
          };
        }),
      };
    });
  }

  share(ctx: RequestCtx, q: z.infer<typeof ShareQuerySchema>) {
    return this.open(ctx, q, async (l) => {
      const { counted } = l.view;
      const groups = [...groupBy(counted, (o) => o.competitorId)].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b));
      const page = groups.slice(0, q.limit);
      const names = new Map((await l.tx.competitor.findMany({ where: { id: { in: page.map(([id]) => id) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      const unknown = counted.filter((o) => !o.competitorId);
      return {
        ...this.asked(l),
        offers: counted.length,
        sellers: sellersOf(counted),
        excluded: await this.excluded(l),
        total: groups.length,
        items: page.map(([id, list]) => ({ competitorId: id, name: names.get(id)!, offers: list.length, products: distinct(list, (o) => o.masterId), pct: percent(list.length, counted.length) })),
        unidentified: { offers: unknown.length, sellers: sellersOf(unknown), pct: percent(unknown.length, counted.length) },
      };
    });
  }

  position(ctx: RequestCtx, productId: string) {
    assertUuid(productId);
    return this.open(ctx, { productId }, async (l) => {
      const product = (await this.products(l.tx, l.tree, [productId])).get(productId);
      if (!product) throw notFound('Producto maestro no encontrado');
      const { counted } = l.view;
      const market = productFigures(counted, product.unit);
      const qty = counted.find((o) => o.qty)?.qty ?? null;
      const ownHidden = !ctx.permissions.has('tienda.ver');
      return {
        basis: 'OFERTADO' as const,
        day: l.today,
        minOffers: MIN_OFFERS,
        inLinePct: IN_LINE_PCT,
        product: product.ref,
        market: { ...market, excluded: await this.excluded(l, productId) },
        ownHidden,
        own: ownHidden ? [] : await this.own(l.tx, productId, market.median, counted, qty),
      };
    });
  }

  /** Nuestros precios en la tienda, de la última foto de cada producto unido. */
  private async own(tx: TenantTx, masterId: string, median: string | null, counted: readonly Counted[], qty: Dec | null) {
    const rows = await tx.storeProduct.findMany({
      where: { hiddenAt: null, tenantProduct: { masterProductId: masterId, archivedAt: null } },
      orderBy: { name: 'asc' },
      include: { snapshots: { orderBy: { day: 'desc' }, take: 1 } },
    });
    return rows.flatMap(({ snapshots: [photo], ...p }) => {
      if (!photo) return [];
      const price = photo.salePriceUsd;
      const pct = price && median !== null ? diffPct(price.toFixed(4), median) : null;
      return [{
        storeProductId: p.id, name: p.name, sku: p.sku, day: fromDay(photo.day), available: photo.available,
        priceUsd: usdText(price), priceUnit: price && qty ? unitText(new D(price).div(qty)) : null,
        diffPct: pct, position: pct === null ? null : positionOf(pct),
        cheaperOffers: price && median !== null ? counted.filter((o) => o.usd.lessThan(price)).length : null,
      }];
    });
  }
}
