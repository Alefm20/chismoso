// Fórmulas del estudio, sin base de datos. Miden lo que se ofrece, nunca lo vendido.
// - Mediana y no media: un precio disparatado no arrastra la cifra.
// - Con menos de MIN_OFFERS ofertas no hay cifra: datos insuficientes.
// - Agotadas, sin precio, sin USD y dudosas no cuentan; se dice cuántas son.
import { Prisma } from '../../generated/prisma/client.js';
import { fromDay, toDay } from '../fx/exchange-rate.service.js';
import type { Dec } from './comparable-unit.js';

const D = Prisma.Decimal;

export const MIN_OFFERS = 3;
/** Un cambio menor que esto, en %, se llama estable. */
export const STABLE_PCT = 1;
/** Hasta esta distancia de la mediana, en %, un precio está en línea con el mercado. */
export const IN_LINE_PCT = 5;

export type Status = 'OK' | 'DATOS_INSUFICIENTES';
export type Exclusion = 'AGOTADA' | 'SIN_PRECIO' | 'SIN_USD' | 'DUDOSA';

/** Una oferta con todo lo necesario para saber cómo estaba un día. */
export type StudyOffer = {
  id: string;
  sellerKey: string;
  competitorId: string | null;
  channelId: string;
  marketId: string | null;
  categoryId: string | null;
  masterId: string | null;
  /** Unidades de medida del producto emparejado; null = no se compara por medida. */
  qty: Dec | null;
  dubious: boolean;
  available: boolean;
  /** Días en Cuba. */
  firstSeenOn: string;
  lastSeenOn: string;
  price: Dec | null;
  priceUsd: Dec | null;
  /** Tasa con la que se pasó a USD el precio vigente; null = estaba en USD. */
  rate: { series: string; day: string } | null;
  /** Precios por día, del más antiguo al más nuevo. Vacío si solo se mira hoy. */
  history: { day: string; usd: Dec | null }[];
};

export type Counted = StudyOffer & { usd: Dec };
export type DayView = { counted: Counted[]; excluded: { offer: StudyOffer; reason: Exclusion }[] };

export const addDays = (day: string, n: number) => fromDay(new Date(toDay(day).getTime() + n * 86_400_000));

/**
 * Las ofertas tal como estaban `day`. Un día pasado toma el precio que regía entonces;
 * las que ya no están cuentan hasta el último día en que se vieron.
 */
export function viewOn(offers: readonly StudyOffer[], day: string, today: string): DayView {
  const view: DayView = { counted: [], excluded: [] };
  for (const o of offers) {
    if (o.firstSeenOn > day) continue;
    const past = day < today;
    const row = past ? o.history.filter((h) => h.day <= day).at(-1) : undefined;
    const hasPrice = past ? row !== undefined : o.price !== null;
    const usd = past ? (row?.usd ?? null) : o.priceUsd;
    const present = o.available || (past && o.lastSeenOn >= day);
    const reason: Exclusion | null = !present ? 'AGOTADA' : !hasPrice ? 'SIN_PRECIO' : usd === null ? 'SIN_USD' : o.dubious ? 'DUDOSA' : null;
    if (reason) view.excluded.push({ offer: o, reason });
    else view.counted.push({ ...o, usd: usd! });
  }
  return view;
}

export function medianOf(values: readonly Dec[]): Dec | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a.comparedTo(b));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : sorted[mid - 1].plus(sorted[mid]).div(2);
}

const text = (v: Dec | null, places: number) => v?.toDecimalPlaces(places, D.ROUND_HALF_UP).toFixed(places) ?? null;
export const usdText = (v: Dec | null) => text(v, 4);
export const unitText = (v: Dec | null) => text(v, 6);

export type Range = { status: Status; offers: number; min: string | null; median: string | null; max: string | null };

/** Mínimo, mediana y máximo, o nada si hay pocas. */
export function rangeOf(values: readonly Dec[], places: 4 | 6 = 4): Range {
  if (values.length < MIN_OFFERS) return { status: 'DATOS_INSUFICIENTES', offers: values.length, min: null, median: null, max: null };
  return { status: 'OK', offers: values.length, min: text(D.min(...values), places), median: text(medianOf(values), places), max: text(D.max(...values), places) };
}

/** Precio por unidad de medida de cada oferta que la tiene. */
export const unitPrices = (offers: readonly Counted[]) => offers.flatMap((o) => (o.qty ? [o.usd.div(o.qty)] : []));
export const sellersOf = (offers: readonly StudyOffer[]) => new Set(offers.map((o) => o.sellerKey)).size;
export const percent = (part: number, total: number) => (total === 0 ? 0 : new D(part).times(100).div(total).toDecimalPlaces(2, D.ROUND_HALF_UP).toNumber());

/** Diferencia en % de `value` respecto a `base`, con dos decimales. */
export function diffPct(value: string, base: string): number | null {
  const b = new D(base);
  return b.isZero() ? null : new D(value).minus(b).times(100).div(b).toDecimalPlaces(2, D.ROUND_HALF_UP).toNumber();
}

/** Con qué tasas se pasaron a USD; null = todas estaban ya en USD. */
export function ratesOf(offers: readonly StudyOffer[]) {
  const rates = offers.flatMap((o) => (o.rate ? [o.rate] : []));
  if (rates.length === 0) return null;
  const days = rates.map((r) => r.day).sort();
  return { offers: rates.length, series: [...new Set(rates.map((r) => r.series))].sort(), from: days[0], to: days.at(-1)! };
}

export type Direction = 'SUBE' | 'BAJA' | 'ESTABLE';
export const directionOf = (pct: number): Direction => (Math.abs(pct) < STABLE_PCT ? 'ESTABLE' : pct > 0 ? 'SUBE' : 'BAJA');

export type Position = 'POR_DEBAJO' | 'EN_LINEA' | 'POR_ENCIMA';
export const positionOf = (pct: number): Position => (Math.abs(pct) <= IN_LINE_PCT ? 'EN_LINEA' : pct > 0 ? 'POR_ENCIMA' : 'POR_DEBAJO');

export function groupBy<T>(items: readonly T[], key: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const list = groups.get(k);
    if (list) list.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

export type StatRow = {
  marketId: string;
  categoryId: string | null;
  masterProductId: string | null;
  competitorId: string | null;
  offers: number;
  sellers: number;
  minUsd: string | null;
  medianUsd: string | null;
  maxUsd: string | null;
  minUnitUsd: string | null;
  medianUnitUsd: string | null;
  maxUnitUsd: string | null;
};

/**
 * Filas de un día: por mercado, categoría, producto, competencia en el mercado y
 * competencia en la categoría. El precio en USD solo se resume por producto; por
 * categoría, solo por unidad de medida y si no es «por unidad», que mezclaría
 * productos distintos.
 */
export function rowsFor(counted: readonly Counted[], perItem: ReadonlySet<string>): StatRow[] {
  const rows: StatRow[] = [];
  const add = (key: Pick<StatRow, 'marketId' | 'categoryId' | 'masterProductId' | 'competitorId'>, list: readonly Counted[], usd: boolean, unit: boolean) => {
    const price = usd ? rangeOf(list.map((o) => o.usd)) : null;
    const measured = unit ? rangeOf(unitPrices(list), 6) : null;
    rows.push({
      ...key, offers: list.length, sellers: sellersOf(list),
      minUsd: price?.min ?? null, medianUsd: price?.median ?? null, maxUsd: price?.max ?? null,
      minUnitUsd: measured?.min ?? null, medianUnitUsd: measured?.median ?? null, maxUnitUsd: measured?.max ?? null,
    });
  };
  for (const [marketId, inMarket] of groupBy(counted, (o) => o.marketId)) {
    const key = { marketId, categoryId: null, masterProductId: null, competitorId: null };
    add(key, inMarket, false, false);
    for (const [competitorId, list] of groupBy(inMarket, (o) => o.competitorId)) add({ ...key, competitorId }, list, false, false);
    for (const [categoryId, inCategory] of groupBy(inMarket, (o) => o.categoryId)) {
      add({ ...key, categoryId }, inCategory, false, !perItem.has(categoryId));
      for (const [competitorId, list] of groupBy(inCategory, (o) => o.competitorId)) add({ ...key, categoryId, competitorId }, list, false, false);
      for (const [masterProductId, list] of groupBy(inCategory, (o) => o.masterId)) add({ ...key, categoryId, masterProductId }, list, true, true);
    }
  }
  return rows;
}
