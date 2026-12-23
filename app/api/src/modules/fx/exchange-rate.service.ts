// Contrato público de las tasas de cambio: conversión exacta entre monedas según
// una serie. Es el único que consulta las tablas de tasas; los demás módulos lo usan.
// - Serie: `seriesKey` si viene; si no, la de la empresa para `usage`; si no, FX_NO_SERIES (422).
//   Una serie archivada cuenta como si no existiera.
// - Tasa vigente: la última con fecha ≤ date; si no hay, FX_NO_RATE (422). No se extrapola.
// - Inversa: solo si la serie no tiene ninguna tasa directa vigente se usa 1/tasa
//   de B→A, con `inverse: true`.
// - Redondeo: solo al final, a 4 decimales, y la mitad se aleja de cero (HALF_UP).
// - `date` es un día de negocio (YYYY-MM-DD). Para pasar un instante al día de
//   Cuba: todayIn('America/Havana', instante).
import { Injectable } from '@nestjs/common';
import { Prisma, type RateUsage } from '../../generated/prisma/client.js';
import { requestScope, writeScope } from '../../core/context/request-context.js';
import { unprocessable } from '../../core/errors/app-error.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';

// Por defecto Decimal calcula con 20 cifras y un importe (14+8) por una tasa (14+4)
// necesita 40: se recortaría antes del redondeo final.
const D = Prisma.Decimal.clone({ precision: 60 });
type Dec = InstanceType<typeof Prisma.Decimal>;

/** Hasta 14 enteros y 8 decimales; con más, el cálculo dejaría de ser exacto. La ruta usa la misma. */
export const AMOUNT_RE = /^-?\d{1,14}(\.\d{1,8})?$/;

export type ConvertInput = {
  amount: string;
  from: string;
  to: string;
  /** YYYY-MM-DD */
  date: string;
  usage?: RateUsage;
  seriesKey?: string;
};

/**
 * - `amount`: importe convertido, 4 decimales HALF_UP.
 * - `rate`: tasa aplicada. Directa: la guardada, 4 decimales. Inversa: 1/tasa
 *   guardada con 10 decimales fijos HALF_UP (`toFixed(10)`), solo informativa: el
 *   importe se calcula como amount / tasa guardada, sin redondeos intermedios.
 * - `rateDate`: fecha de la tasa usada (YYYY-MM-DD); en misma moneda, la `date` pedida.
 * - `seriesKey`: serie usada; `null` en misma moneda si no se pidió serie (no se resuelve ninguna).
 * - `inverse`: true si se usó 1/tasa de B→A.
 */
export type ConvertResult = { amount: string; rate: string; rateDate: string; seriesKey: string | null; inverse: boolean };

export const round4 = (d: Dec) => d.toDecimalPlaces(4, D.ROUND_HALF_UP).toFixed(4);
export const toDay = (date: string) => new Date(`${date}T00:00:00.000Z`);
export const fromDay = (d: Date) => d.toISOString().slice(0, 10);
/** YYYY-MM-DD que existe en el calendario (Date.parse acepta el 30 de febrero). */
export function isDay(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = toDay(date);
  return !Number.isNaN(d.getTime()) && fromDay(d) === date;
}
function assertDay(date: string): void {
  if (!isDay(date)) throw unprocessable('FX_INVALID_DATE', 'La fecha no es válida: se espera un día real como YYYY-MM-DD', { date });
}
export const DEFAULT_TZ = 'America/Havana';
/** Día (YYYY-MM-DD) de `now` en la zona de negocio de la empresa; por defecto, la de Cuba. */
export function todayIn(timeZone: string | null | undefined, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || DEFAULT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }
}

@Injectable()
export class ExchangeRateService {
  constructor(private readonly db: TenantDb) {}

  /**
   * Sin `tx` usa la empresa de la petición en curso. Fuera de una petición (un
   * trabajador) no se adivina la empresa: hay que pasar la transacción.
   */
  private async read<T>(tx: TenantTx | undefined, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    if (tx) return fn(tx);
    const tenantId = writeScope.getStore()?.tenantId ?? requestScope.getStore()?.tenantId;
    if (!tenantId) throw new Error('ExchangeRateService: fuera de una petición hay que pasar la transacción de TenantDb.run');
    return this.db.run(tenantId, fn);
  }

  private async latest(tx: TenantTx, seriesId: string, from: string, to: string, date: string) {
    return tx.exchangeRate.findFirst({
      where: { seriesId, from, to, date: { lte: toDay(date) }, archivedAt: null },
      orderBy: { date: 'desc' },
      select: { rate: true, date: true },
    });
  }

  /** Tasa directa vigente en `date`, o null si no hay (no prueba la inversa). */
  async rateAt(seriesKey: string, from: string, to: string, date: string, tx?: TenantTx): Promise<{ rate: string; date: string } | null> {
    assertDay(date);
    return this.read(tx, async (t) => {
      const series = await t.exchangeRateSeries.findUnique({ where: { key: seriesKey } });
      if (!series || series.archivedAt) return null;
      const hit = await this.latest(t, series.id, from.toUpperCase(), to.toUpperCase(), date);
      return hit ? { rate: new D(hit.rate).toFixed(4), date: fromDay(hit.date) } : null;
    });
  }

  /** Con `usage`, la serie es la de la empresa de la transacción (RLS). */
  async convert(input: ConvertInput, tx?: TenantTx): Promise<ConvertResult> {
    const from = input.from.toUpperCase();
    const to = input.to.toUpperCase();
    assertDay(input.date);
    if (!AMOUNT_RE.test(input.amount)) {
      throw unprocessable('FX_INVALID_AMOUNT', 'El importe no es válido: se espera un decimal como 1234.56, con hasta 14 enteros y 8 decimales', { amount: input.amount.slice(0, 40) });
    }
    const amount = new D(input.amount);
    if (from === to) {
      return { amount: round4(amount), rate: '1.0000', rateDate: input.date, seriesKey: input.seriesKey ?? null, inverse: false };
    }
    return this.read(tx, async (t) => {
      let seriesKey = input.seriesKey;
      if (!seriesKey && input.usage) {
        const usage = await t.tenantRateUsage.findFirst({ where: { usage: input.usage, archivedAt: null }, select: { series: { select: { key: true } } } });
        seriesKey = usage?.series.key;
      }
      const series = seriesKey ? await t.exchangeRateSeries.findUnique({ where: { key: seriesKey } }) : null;
      if (!series || series.archivedAt) throw unprocessable('FX_NO_SERIES', 'No hay serie de tasas para esta conversión', { usage: input.usage ?? null, seriesKey: seriesKey ?? null });

      const direct = await this.latest(t, series.id, from, to, input.date);
      if (direct) {
        const rate = new D(direct.rate);
        return { amount: round4(amount.times(rate)), rate: rate.toFixed(4), rateDate: fromDay(direct.date), seriesKey: series.key, inverse: false };
      }
      const inv = await this.latest(t, series.id, to, from, input.date);
      if (inv) {
        const base = new D(inv.rate);
        return {
          amount: round4(amount.div(base)),
          rate: new D(1).div(base).toFixed(10, D.ROUND_HALF_UP),
          rateDate: fromDay(inv.date),
          seriesKey: series.key,
          inverse: true,
        };
      }
      throw unprocessable('FX_NO_RATE', `No hay tasa ${from}→${to} en ${series.key} con fecha ≤ ${input.date}`, { seriesKey: series.key, from, to, date: input.date });
    });
  }
}
