// Único punto que escribe offer_price_history y el precio vigente de una oferta.
// Lo que se registra es lo que se ofrece, no lo que se vende.
//
// - El historial solo se añade: una fila cuando cambia el importe o la moneda.
// - La última fila (por día y alta) es siempre el precio vigente de la oferta.
// - Una observación atrasada, de un día anterior al último en que se vio la oferta,
//   entra en su sitio y no cambia el precio vigente.
// - USD: serie MERCADO de la empresa y tasa del día de la observación en Cuba. Sin
//   serie o sin tasa se guarda sin USD.
// - Repetir una observación (mismo día, importe, moneda y ejecución) no añade nada,
//   salvo una corrección de una persona, que vuelve a poner ese precio como vigente.
//
// Quien cree la oferta pone en firstSeenAt y lastSeenAt el día en que se vio
// (`seenAt`), no la hora del alta: con lastSeenAt se sabe si algo llega atrasado. Por
// lo mismo, quien vea una oferta sin precio (S7-B) no sube lastSeenAt: lo mueve solo
// una observación de precio, y su día es el último en que se vio el precio vigente.
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { requestScope, writeScope } from '../../core/context/request-context.js';
import { AppError, notFound, unprocessable } from '../../core/errors/app-error.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { DEFAULT_TZ, ExchangeRateService, fromDay, isDay, round4, toDay, todayIn } from '../fx/exchange-rate.service.js';
import { MIN_DAY } from '../fx/fx-rules.js';

// Con 20 cifras, las de por defecto, una división se recortaría antes del redondeo final.
const D = Prisma.Decimal.clone({ precision: 60 });
type Dec = InstanceType<typeof Prisma.Decimal>;

/** Lo que cabe en Decimal(18,4). */
const MAX_AMOUNT = new D('99999999999999.9999');
/** Ofertas por llamada a observeMany: cabe con holgura en los 5 s de una transacción. */
export const OBSERVE_MAX = 500;

export type Observation = {
  /** Decimal como texto, mayor que cero. Se redondea a 4 decimales. */
  amount: string;
  /** Código de 3 letras. */
  currency: string;
  /** Día en Cuba (YYYY-MM-DD) o el instante en que se vio. */
  date: string | Date;
  runId?: string | null;
  /**
   * La pone una persona a sabiendas: volver a un precio anterior del mismo día lo deja
   * vigente. Sin esto se toma por una lectura repetida. Una recogida no la usa.
   */
  correction?: boolean;
};

export type ObserveResult = {
  /** Se añadió una fila al historial. */
  added: boolean;
  /** Cambió el precio vigente (también el primero). */
  changed: boolean;
  /** Llegó atrasada: no toca el precio vigente. */
  late: boolean;
  /** El precio quedó sin USD por falta de serie o de tasa. */
  usdMissing: boolean;
};

type Point = { day: string; amount: Dec; currency: string; runId: string | null; createdAt: Date };
type Usd = { amountUsd: string | null; rate: string | null; rateDate: string | null; rateSeries: string | null };
type Quote = { value: Dec; inverse: boolean; rate: string; rateDate: string; rateSeries: string | null } | null;
type Clean = { amount: Dec; currency: string; day: string; runId: string | null; correction: boolean };
type OfferState = {
  id: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  points: Point[];
  price: (Usd & { amount: Dec; currency: string }) | null;
};
type NewRow = Prisma.OfferPriceHistoryCreateManyInput;

const NO_USD: Usd = { amountUsd: null, rate: null, rateDate: null, rateSeries: null };
const same = (p: { amount: Dec; currency: string }, o: { amount: Dec; currency: string }) => p.currency === o.currency && p.amount.equals(o.amount);

/**
 * Momento que se guarda en firstSeenAt/lastSeenAt para un día de Cuba: ahora si es
 * hoy; si no, el mediodía UTC, que cae en ese mismo día en Cuba y en UTC.
 */
export function seenAt(day: string, now = new Date()): Date {
  return todayIn(DEFAULT_TZ, now) === day ? now : new Date(`${day}T12:00:00.000Z`);
}

/** Valida y normaliza una observación. Para descartar las malas antes de llamar a observeMany. */
export function checkObservation(o: Observation, now = new Date()): Clean {
  const invalid = (code: string, message: string) => unprocessable(code, message);
  if (!/^\d{1,14}(\.\d{1,30})?$/.test(o.amount)) throw invalid('OFFER_PRICE_INVALID', 'El precio no es válido: se espera un decimal como 1234.56, con hasta 14 cifras enteras');
  const amount = new D(o.amount).toDecimalPlaces(4, D.ROUND_HALF_UP);
  if (amount.lessThanOrEqualTo(0) || amount.greaterThan(MAX_AMOUNT)) throw invalid('OFFER_PRICE_INVALID', 'El precio debe ser mayor que cero y tener hasta 14 cifras enteras');
  const currency = o.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw invalid('OFFER_CURRENCY_INVALID', 'La moneda debe ser un código de 3 letras, como USD o CUP');
  const day = o.date instanceof Date ? (Number.isNaN(o.date.getTime()) ? '' : todayIn(DEFAULT_TZ, o.date)) : o.date;
  if (!isDay(day)) throw invalid('OFFER_DATE_INVALID', 'La fecha no es válida: se espera un día real como YYYY-MM-DD');
  // Una fecha futura fijaría ese precio como el vigente hasta que llegara el día.
  if (day < MIN_DAY || day > todayIn(DEFAULT_TZ, now)) throw invalid('OFFER_DATE_RANGE', `La fecha debe estar entre ${MIN_DAY} y hoy (hora de Cuba)`);
  return { amount, currency, day, runId: o.runId ?? null, correction: o.correction === true };
}

@Injectable()
export class OfferPriceService {
  constructor(
    private readonly fx: ExchangeRateService,
    private readonly audit: AuditService,
  ) {}

  /** Una observación de precio de una oferta. La oferta se vuelve a leer, bloqueada. */
  async observe(tx: TenantTx, offer: { id: string }, obs: Observation): Promise<ObserveResult> {
    return (await this.observeMany(tx, [{ offer, obs }]))[0];
  }

  /**
   * Varias a la vez (hasta OBSERVE_MAX) con unas pocas consultas; los resultados van en
   * el orden de entrada. Si una no es válida o su oferta no existe, lanza un error antes
   * de escribir. Si una oferta trae varios precios del mismo día y ejecución, cuenta el
   * último del lote; los demás vuelven con added y changed a false.
   * Para más, varias transacciones: repetir un grupo no duplica nada.
   *
   * Fuera de una petición deja un AuditEvent del sistema por llamada si algo cambió.
   */
  async observeMany(tx: TenantTx, items: readonly { offer: { id: string }; obs: Observation }[]): Promise<ObserveResult[]> {
    if (items.length === 0) return [];
    if (items.length > OBSERVE_MAX) throw new Error(`observeMany admite hasta ${OBSERVE_MAX} observaciones por llamada`);
    const now = new Date();
    const clean = items.map((i) => checkObservation(i.obs, now));
    const { tenantId, offers } = await this.lockOffers(tx, [...new Set(items.map((i) => i.offer.id))]);
    const { results, counted, rows } = await this.apply(tx, tenantId, offers, items, clean, now);
    if (rows.length > 0) await tx.offerPriceHistory.createMany({ data: rows });
    await this.saveOffers(tx, [...offers.values()]);
    if (rows.length > 0 || counted.some((r) => r.changed)) await this.auditSystem(tx, tenantId, items, clean, counted, rows.length);
    return results;
  }

  /**
   * Qué haría observeMany con lo que hay ahora, sin escribir, bloquear ni auditar: para
   * enseñar una carga antes de confirmarla. Sin tope de observaciones. `newOn`: la oferta
   * aún no existe y se crearía vista ese día; su `id` es cualquiera que no se repita.
   */
  async previewMany(tx: TenantTx, tenantId: string, items: readonly { offer: { id: string; newOn?: string }; obs: Observation }[]): Promise<ObserveResult[]> {
    const now = new Date();
    const clean = items.map((i) => checkObservation(i.obs, now));
    const fresh = new Map(items.flatMap((i) => (i.offer.newOn ? [[i.offer.id, seenAt(i.offer.newOn, now)] as const] : [])));
    const ids = [...new Set(items.map((i) => i.offer.id))].filter((id) => !fresh.has(id));
    const offers = ids.length > 0 ? (await this.readOffers(tx, ids)).offers : new Map<string, OfferState>();
    for (const [id, seen] of fresh) offers.set(id, { id, firstSeenAt: seen, lastSeenAt: seen, points: [], price: null });
    return (await this.apply(tx, tenantId, offers, items, clean, now)).results;
  }

  /** Aplica las observaciones a las ofertas leídas, en memoria. */
  private async apply(tx: TenantTx, tenantId: string, offers: Map<string, OfferState>, items: readonly { offer: { id: string } }[], clean: Clean[], now: Date) {
    const results: ObserveResult[] = [];
    const rows: NewRow[] = [];
    const quotes = new Map<string, Quote>();
    // De cada oferta, día y ejecución cuenta solo la última. Las anteriores podrían no
    // dejar fila, y al repetir el lote parecerían nuevas y cambiarían el vigente.
    const keyOf = (i: number) => `${items[i].offer.id}|${clean[i].day}|${clean[i].runId ?? ''}`;
    const kept = new Map(items.map((_, i) => [keyOf(i), i]));
    // Por fecha: así un lote desordenado da el mismo historial que uno ordenado.
    const order = [...kept.values()].sort((a, b) => clean[a].day.localeCompare(clean[b].day) || a - b);
    for (const i of order) {
      const usd = await this.toUsd(tx, quotes, clean[i]);
      results[i] = await this.applyOne(tx, quotes, tenantId, offers.get(items[i].offer.id)!, clean[i], usd, rows, now);
    }
    const counted = order.map((i) => results[i]);
    items.forEach((_, i) => {
      results[i] ??= { ...results[kept.get(keyOf(i))!], added: false, changed: false };
    });
    return { results, counted, rows };
  }

  /** Bloquea las ofertas (en orden, para que dos lotes no se esperen entre sí) y lee su historial. */
  private async lockOffers(tx: TenantTx, ids: string[]) {
    await tx.$queryRaw`SELECT id FROM offer WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
    // Después del bloqueo: se ve lo que confirmó quien lo tuviera antes.
    return this.readOffers(tx, ids);
  }

  private async readOffers(tx: TenantTx, ids: string[]) {
    const found = await tx.offer.findMany({
      where: { id: { in: ids } },
      select: { id: true, tenantId: true, firstSeenAt: true, lastSeenAt: true },
    });
    if (found.length !== ids.length) throw notFound('Oferta no encontrada');
    const history = await tx.offerPriceHistory.findMany({
      where: { offerId: { in: ids } },
      select: { offerId: true, date: true, amount: true, currency: true, runId: true, createdAt: true },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const offers = new Map<string, OfferState>(found.map((o) => [o.id, { id: o.id, firstSeenAt: o.firstSeenAt, lastSeenAt: o.lastSeenAt, points: [], price: null }]));
    for (const h of history) {
      offers.get(h.offerId)!.points.push({ day: fromDay(h.date), amount: new D(h.amount), currency: h.currency.trim(), runId: h.runId, createdAt: h.createdAt });
    }
    return { tenantId: found[0].tenantId, offers };
  }

  private async applyOne(tx: TenantTx, quotes: Map<string, Quote>, tenantId: string, offer: OfferState, o: Clean, usd: Usd, rows: NewRow[], now: Date): Promise<ObserveResult> {
    const { points } = offer;
    const last = points.at(-1);
    const seenDay = todayIn(DEFAULT_TZ, offer.lastSeenAt);
    const latest = last && (last.day > seenDay ? last.day : seenDay);
    const late = latest !== undefined && o.day < latest;
    const prev = points.filter((p) => p.day <= o.day).at(-1);
    const repeated = !o.correction && points.some((p) => p.day === o.day && p.runId === o.runId && same(p, o));

    const add = (p: Omit<Clean, 'correction'>, value: Usd) => {
      // Dos altas del mismo día se ordenan por createdAt: nunca iguales.
      const newest = points.reduce((m, x) => Math.max(m, x.createdAt.getTime() + 1), now.getTime());
      const createdAt = new Date(newest);
      const at = points.findIndex((x) => x.day > p.day);
      points.splice(at < 0 ? points.length : at, 0, { day: p.day, amount: p.amount, currency: p.currency, runId: p.runId, createdAt });
      rows.push({
        tenantId, offerId: offer.id, amount: p.amount, currency: p.currency, amountUsd: value.amountUsd, rate: value.rate,
        rateDate: value.rateDate ? toDay(value.rateDate) : null, rateSeries: value.rateSeries, date: toDay(p.day), runId: p.runId, createdAt,
      });
    };

    const added = !repeated && !(prev && same(prev, o));
    if (added) {
      add(o, usd);
      // Atrasada y sin filas posteriores: el precio vigente se vio después sin cambios y
      // no dejó fila. Se anota con el día en que se vio; si no, el historial diría que
      // el vigente es el atrasado.
      if (late && last && prev === last) {
        const seen: Clean = { amount: last.amount, currency: last.currency, day: latest!, runId: null, correction: false };
        add(seen, await this.toUsd(tx, quotes, seen));
      }
    }
    // Una repetición de un precio anterior del mismo día no lo devuelve a vigente.
    const current = !late && same(points.at(-1)!, o);
    if (current) offer.price = { amount: o.amount, currency: o.currency, ...usd };
    if (o.day < todayIn(DEFAULT_TZ, offer.firstSeenAt)) offer.firstSeenAt = seenAt(o.day, now);
    // El primer precio fija el día aunque la oferta se anotara después sin precio: si no,
    // los siguientes contarían como atrasados.
    if (o.day > seenDay || !last) offer.lastSeenAt = seenAt(o.day, now);
    return { added, changed: current && !(last && same(last, o)), late, usdMissing: usd.amountUsd === null };
  }

  /** Tasa de una moneda en un día, una sola vez por lote. null = no hay serie o tasa. */
  private async quote(tx: TenantTx, quotes: Map<string, Quote>, currency: string, day: string): Promise<Quote> {
    const key = `${currency}|${day}`;
    const known = quotes.get(key);
    if (known !== undefined) return known;
    let quote: Quote = null;
    try {
      const r = await this.fx.convert({ amount: '1', from: currency, to: 'USD', date: day, usage: 'MERCADO' }, tx);
      // La inversa llega redondeada a 10 decimales: para no perder exactitud se divide por la guardada.
      const base = r.inverse && r.seriesKey ? await this.fx.rateAt(r.seriesKey, 'USD', currency, day, tx) : null;
      if (!r.inverse || base) quote = { value: new D(base?.rate ?? r.rate), inverse: r.inverse, rate: r.rate, rateDate: r.rateDate, rateSeries: r.seriesKey };
    } catch (err) {
      if (!(err instanceof AppError && (err.code === 'FX_NO_RATE' || err.code === 'FX_NO_SERIES'))) throw err;
    }
    quotes.set(key, quote);
    return quote;
  }

  private async toUsd(tx: TenantTx, quotes: Map<string, Quote>, o: Clean): Promise<Usd> {
    const q = await this.quote(tx, quotes, o.currency, o.day);
    if (!q) return NO_USD;
    const amountUsd = new D(round4(q.inverse ? o.amount.div(q.value) : o.amount.times(q.value)));
    // Un resultado que no cabe, o que se queda en cero, no es un precio en USD.
    if (amountUsd.isZero() || amountUsd.greaterThan(MAX_AMOUNT)) return NO_USD;
    return { amountUsd: amountUsd.toFixed(4), rate: q.rate, rateDate: q.rateDate, rateSeries: q.rateSeries };
  }

  /** Precio vigente y fechas de todas las ofertas en una consulta. */
  private async saveOffers(tx: TenantTx, offers: OfferState[]) {
    const priced = offers.map((o) => o.price !== null);
    await tx.$executeRaw`
      UPDATE offer AS o SET
        current_price = CASE WHEN n.priced THEN n.amount::numeric ELSE o.current_price END,
        currency = CASE WHEN n.priced THEN n.currency ELSE o.currency END,
        current_price_usd = CASE WHEN n.priced THEN n.amount_usd::numeric ELSE o.current_price_usd END,
        first_seen_at = n.first_seen::timestamptz AT TIME ZONE 'UTC',
        last_seen_at = n.last_seen::timestamptz AT TIME ZONE 'UTC',
        updated_at = now() AT TIME ZONE 'UTC'
      FROM unnest(
        ${offers.map((o) => o.id)}::uuid[], ${priced}::boolean[],
        ${offers.map((o) => o.price?.amount.toFixed(4) ?? null)}::text[], ${offers.map((o) => o.price?.currency ?? null)}::text[],
        ${offers.map((o) => o.price?.amountUsd ?? null)}::text[],
        ${offers.map((o) => o.firstSeenAt.toISOString())}::text[], ${offers.map((o) => o.lastSeenAt.toISOString())}::text[]
      ) AS n(id, priced, amount, currency, amount_usd, first_seen, last_seen)
      WHERE o.id = n.id`;
  }

  /**
   * En una petición audita el interceptor (o su servicio, con @SkipAuditTx). En un
   * trabajador no hay ninguno de los dos, y un cambio de precio no puede quedar sin registro.
   */
  private async auditSystem(tx: TenantTx, tenantId: string, items: readonly { offer: { id: string } }[], clean: Clean[], results: ObserveResult[], rows: number) {
    if (writeScope.getStore() || requestScope.getStore()) return;
    const runs = new Set(clean.map((c) => c.runId));
    const runId = runs.size === 1 ? clean[0].runId : null;
    const single = items.length === 1 ? items[0].offer.id : null;
    await this.audit.record(
      {
        tenantId, actorType: 'SYSTEM', userId: null, origin: 'SISTEMA', action: 'ofertas.precios.registrar',
        ...(runId ? { entityType: 'scrape_run', entityId: runId } : single ? { entityType: 'offer', entityId: single } : { entityType: 'offer_price_history', entityId: tenantId }),
        after: {
          observaciones: items.length, filas: rows, cambios: results.filter((r) => r.changed).length,
          atrasadas: results.filter((r) => r.late).length, sinUsd: results.filter((r) => r.usdMissing).length,
          ...(single ? { offerId: single } : {}),
        },
      },
      tx,
    );
  }
}
