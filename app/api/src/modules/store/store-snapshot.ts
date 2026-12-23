// Reglas de la foto diaria, sin base de datos: qué se guarda de un producto, qué
// se conserva al leer otra vez el mismo día y qué se puede decir de lo vendido.
import {
  Prisma,
  type StoreReadState,
  type StoreSyncStatus,
} from '../../generated/prisma/client.js';
import { DEFAULT_TZ, todayIn } from '../fx/exchange-rate.service.js';
import type { StoreItem, StoreWarning } from './store.gateway.js';

/** Importes y cantidades con 4 decimales, como en la base; null = no se sabe. */
export interface Photo {
  currency: string | null;
  price: string | null;
  salePrice: string | null;
  priceFrom: string | null;
  priceTo: string | null;
  available: boolean | null;
  stock: string | null;
  sold: string | null;
  warnings: string[];
}

/**
 * Las existencias son de una lectura anterior del mismo día, y la última apunta a
 * que ya no quedan, sin poder asegurarlo.
 */
export const STOCK_KEPT_WARNING = 'STOCK_FROM_EARLIER_READ';

/** Con uno de estos, la cantidad guardada puede no ser la de verdad. */
export const DOUBTFUL_STOCK_WARNINGS = ['STOCK_ZERO_UNCERTAIN', STOCK_KEPT_WARNING];

const STOCK_WARNINGS: string[] = [
  'STOCK_ZERO_UNCERTAIN',
  'VARIANT_STOCK_UNKNOWN',
  'STOCK_INVALID',
  STOCK_KEPT_WARNING,
] satisfies (StoreWarning | typeof STOCK_KEPT_WARNING)[];
const SOLD_WARNINGS: string[] = ['SOLD_INVALID'] satisfies StoreWarning[];
const isPriceWarning = (warning: string) =>
  !STOCK_WARNINGS.includes(warning) && !SOLD_WARNINGS.includes(warning);

/** Las columnas son Decimal(18,4): catorce enteros. */
const LIMIT = new Prisma.Decimal('1e14');

export function toColumn(value: string): string | null {
  const text = new Prisma.Decimal(value).toFixed(4);
  return new Prisma.Decimal(text).abs().lt(LIMIT) ? text : null;
}

export function photoOf(item: StoreItem): Photo {
  const warnings = new Set<string>(item.warnings);
  const column = (value: string | null | undefined, warning: StoreWarning) => {
    const read = value ? toColumn(value) : null;
    if (value && read === null) warnings.add(warning);
    return read;
  };
  return {
    currency: item.currency,
    price: column(item.regularPrice, 'PRICE_INVALID'),
    salePrice: column(item.salePrice, 'PRICE_INVALID'),
    priceFrom: column(item.priceRange?.min, 'PRICE_INVALID'),
    priceTo: column(item.priceRange?.max, 'PRICE_INVALID'),
    available: item.available,
    stock: column(item.stock, 'STOCK_INVALID'),
    sold: column(item.sold, 'SOLD_INVALID'),
    warnings: [...warnings],
  };
}

/**
 * Otra lectura el mismo día. Manda la última, salvo donde sabe menos que la
 * anterior: precio, existencias y vendidos se deciden por separado, y cada uno
 * se queda con los avisos de la lectura de la que sale.
 */
export function mergePhoto(before: Photo, next: Photo): Photo {
  const price = knowsLessPrice(before, next) ? before : next;
  const keepsStock = knowsLessStock(before, next);
  const stock = keepsStock ? before : next;
  const stockWarnings = new Set(
    stock.warnings.filter((w) => STOCK_WARNINGS.includes(w)),
  );
  // Un 0 dudoso y `available: false` salen del mismo cálculo de la tienda: no
  // bastan para dar por bueno el 0, pero sí para no callarlo.
  if (keepsStock && (isDoubtfulZero(next) || next.available === false))
    stockWarnings.add(STOCK_KEPT_WARNING);
  const sold = next.sold === null && before.sold !== null ? before : next;
  return {
    currency: price.currency,
    price: price.price,
    salePrice: price.salePrice,
    priceFrom: price.priceFrom,
    priceTo: price.priceTo,
    available: next.available ?? before.available,
    stock: stock.stock,
    sold: sold.sold,
    warnings: [
      ...price.warnings.filter(isPriceWarning),
      ...stockWarnings,
      ...sold.warnings.filter((w) => SOLD_WARNINGS.includes(w)),
    ],
  };
}

const hasPrice = (photo: Photo) =>
  photo.salePrice !== null || photo.priceFrom !== null;

function knowsLessPrice(before: Photo, next: Photo): boolean {
  if (!hasPrice(next)) return hasPrice(before);
  // Mismo precio de venta, pero esta vez sin el normal.
  return (
    next.price === null &&
    before.price !== null &&
    next.currency === before.currency &&
    next.salePrice !== null &&
    next.salePrice === before.salePrice
  );
}

function knowsLessStock(before: Photo, next: Photo): boolean {
  if (before.stock === null) return false;
  return (
    next.stock === null || (isDoubtfulZero(next) && !isDoubtfulZero(before))
  );
}

const isDoubtfulZero = (photo: Photo) =>
  photo.warnings.includes('STOCK_ZERO_UNCERTAIN');

export const SOLD_NOTES = [
  'PRIMERA_FOTO',
  'HUECO_DE_DIAS',
  'SIN_DATO',
  'ACUMULADO_BAJA',
] as const;
export type SoldNote = (typeof SOLD_NOTES)[number];

interface SoldPhoto {
  day: Date;
  sold: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Vendidos entre la foto anterior y esta. La tienda solo da el total acumulado:
 * si no se puede restar con seguridad, null y el motivo; nunca un 0 inventado.
 */
export function soldInDay(
  previous: SoldPhoto | null,
  current: SoldPhoto,
): { soldInDay: string | null; soldNote: SoldNote | null } {
  const unknown = (soldNote: SoldNote) => ({ soldInDay: null, soldNote });
  if (!previous) return unknown('PRIMERA_FOTO');
  if (current.day.getTime() - previous.day.getTime() !== DAY_MS)
    return unknown('HUECO_DE_DIAS');
  if (previous.sold === null || current.sold === null)
    return unknown('SIN_DATO');
  const sold = new Prisma.Decimal(current.sold).minus(previous.sold);
  if (sold.isNegative() && !sold.isZero()) return unknown('ACUMULADO_BAJA');
  return { soldInDay: sold.toFixed(4), soldNote: null };
}

/** Desde esta hora de Cuba; si el trabajador estaba parado, en cuanto vuelva. */
const DAILY_HOUR = 6;
const MAX_DAILY_READS = 3;
/** Algo más que la hora que el cliente espera tras un login rechazado. */
const RETRY_MS = 65 * 60 * 1000;

interface PastRun {
  startedAt: Date;
  status: StoreSyncStatus;
  catalogState: StoreReadState | null;
  inventoryState: StoreReadState | null;
}

const isWhole = (run: PastRun) =>
  run.status === 'COMPLETADA' &&
  run.catalogState === 'COMPLETA' &&
  run.inventoryState !== 'PARCIAL';

/**
 * ¿Toca la lectura diaria? Una lectura entera, también a petición, vale por la
 * del día. Fallida o a medias, se repite hasta tres veces, espaciadas.
 */
export function dailyDue(runs: PastRun[], now: Date): boolean {
  const today = todayIn(DEFAULT_TZ, now);
  const done = runs.filter((r) => todayIn(DEFAULT_TZ, r.startedAt) === today);
  const last = Math.max(0, ...done.map((r) => r.startedAt.getTime()));
  return (
    hourInCuba(now) >= DAILY_HOUR &&
    !done.some(isWhole) &&
    done.length < MAX_DAILY_READS &&
    now.getTime() - last >= RETRY_MS
  );
}

function hourInCuba(now: Date): number {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: DEFAULT_TZ,
    hour: '2-digit',
    hourCycle: 'h23',
  });
  return Number(format.format(now));
}
