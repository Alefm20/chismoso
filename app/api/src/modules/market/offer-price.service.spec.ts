import { Prisma } from '../../generated/prisma/client.js';
import type { AuditService } from '../../core/audit/audit.service.js';
import { requestScope, writeScope, type RequestCtx } from '../../core/context/request-context.js';
import { AppError } from '../../core/errors/app-error.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import type { ExchangeRateService } from '../fx/exchange-rate.service.js';
import { checkObservation, OBSERVE_MAX, OfferPriceService, seenAt, type Observation } from './offer-price.service.js';

const D = Prisma.Decimal;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Serie MERCADO con USD->CUP: convert la usa como inversa. */
function fx(rates: Record<string, string> = { '2026-11-01': '925' }) {
  const rateOn = (date: string) => Object.keys(rates).sort().filter((d) => d <= date).at(-1);
  const convert = vi.fn(async ({ from, date }: { from: string; date: string }) => {
    if (from === 'USD') return { amount: '1.0000', rate: '1.0000', rateDate: date, seriesKey: null, inverse: false };
    const d = rateOn(date);
    if (!d) throw new AppError(422, 'FX_NO_RATE', 'sin tasa');
    return { amount: '0.0000', rate: new D(1).div(rates[d]).toFixed(10), rateDate: d, seriesKey: 'mercado', inverse: true };
  });
  const rateAt = async (_s: string, _f: string, _t: string, date: string) => ({ rate: new D(rates[rateOn(date)!]).toFixed(4), date });
  return { convert, rateAt } as unknown as ExchangeRateService & { convert: typeof convert };
}

type Row = { offerId: string; date: Date; amount: Prisma.Decimal; currency: string; amountUsd: string | null; rate: string | null; rateDate: Date | null; rateSeries: string | null; runId: string | null; createdAt: Date };
type StoredOffer = { id: string; tenantId: string; firstSeenAt: Date; lastSeenAt: Date; price: string | null; currency: string | null; usd: string | null };

/** Base en memoria con lo que usa el servicio. Lo real (bloqueos, SQL) se prueba en market.e2e-spec.ts. */
function setup(rates?: Record<string, string>, ids = ['o1']) {
  const rows: Row[] = [];
  const offers = new Map<string, StoredOffer>(
    ids.map((id) => [id, { id, tenantId: 't1', firstSeenAt: seenAt('2026-11-20'), lastSeenAt: seenAt('2026-11-20'), price: null, currency: null, usd: null }]),
  );
  const tx = {
    $queryRaw: async () => [],
    $executeRaw: async (_sql: unknown, ids_: string[], priced: boolean[], amounts: string[], currencies: string[], usds: string[], first: string[], last: string[]) => {
      ids_.forEach((id, i) => {
        const o = offers.get(id)!;
        if (priced[i]) Object.assign(o, { price: amounts[i], currency: currencies[i], usd: usds[i] });
        Object.assign(o, { firstSeenAt: new Date(first[i]), lastSeenAt: new Date(last[i]) });
      });
    },
    offer: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.flatMap((id) => offers.get(id) ?? []) },
    offerPriceHistory: {
      findMany: async () => [...rows].sort((a, b) => a.date.getTime() - b.date.getTime() || a.createdAt.getTime() - b.createdAt.getTime()),
      createMany: async ({ data }: { data: Row[] }) => void rows.push(...data),
    },
  } as unknown as TenantTx;
  const record = vi.fn().mockResolvedValue(undefined);
  const rate = fx(rates);
  const svc = new OfferPriceService(rate, { record } as unknown as AuditService);
  const observe = (date: string | Date, amount: string, currency = 'USD', runId?: string) => svc.observe(tx, { id: 'o1' }, { amount, currency, date, runId });
  const history = async () => (await (tx.offerPriceHistory.findMany as unknown as () => Promise<Row[]>)()).map((r) => `${ymd(r.date)} ${new D(r.amount).toString()} ${r.currency}`);
  return { svc, tx, rows, offers, offer: offers.get('o1')!, record, rate, observe, history };
}

describe('OfferPriceService.observe: historial', () => {
  it('añade una fila solo si cambia el importe o la moneda (130 -> 125 -> 115 -> 115)', async () => {
    const m = setup();
    for (const [date, amount] of [['2026-11-20', '130'], ['2026-11-23', '125'], ['2026-11-27', '115'], ['2026-11-30', '115']]) await m.observe(date, amount);
    expect(await m.history()).toEqual(['2026-11-20 130 USD', '2026-11-23 125 USD', '2026-11-27 115 USD']);
    expect(m.offer).toMatchObject({ price: '115.0000', currency: 'USD', usd: '115.0000' });
    expect(ymd(m.offer.lastSeenAt)).toBe('2026-11-30');
  });

  it('repetir la misma observación no añade nada; cambiar de moneda sí', async () => {
    const m = setup();
    expect(await m.observe('2026-11-20', '12')).toEqual({ added: true, changed: true, late: false, usdMissing: false });
    expect(await m.observe('2026-11-20', '12.0000', 'usd')).toEqual({ added: false, changed: false, late: false, usdMissing: false });
    expect(await m.observe('2026-11-21', '12', 'CUP')).toMatchObject({ added: true, changed: true });
    expect(m.rows).toHaveLength(2);
  });

  it('el mismo día, una lectura repetida no devuelve a vigente el precio anterior; otra ejecución que lo ve de nuevo, sí', async () => {
    const m = setup();
    await m.observe('2026-11-20', '100', 'USD', 'run1');
    await m.observe('2026-11-20', '120', 'USD', 'run2');
    expect(await m.observe('2026-11-20', '100', 'USD', 'run1')).toMatchObject({ added: false, changed: false });
    expect(m.offer.price).toBe('120.0000');
    expect(await m.observe('2026-11-20', '100', 'USD', 'run3')).toMatchObject({ added: true, changed: true });
    expect(m.offer.price).toBe('100.0000');
    // La última fila es la vigente aunque las tres sean del mismo día y milisegundo.
    expect((await m.history()).at(-1)).toBe('2026-11-20 100 USD');
  });

  it.each([['importe', '1200', 'USD'], ['moneda', '100', 'CUP']])('corregir el mismo día y volver al anterior (%s) lo deja vigente; un doble envío no duplica', async (_, amount, currency) => {
    const m = setup();
    const correct = (a: string, c: string) => m.svc.observe(m.tx, { id: 'o1' }, { amount: a, currency: c, date: '2026-11-20', correction: true });
    await m.observe('2026-11-20', '100');
    await correct(amount, currency);
    expect(await correct('100', 'USD')).toMatchObject({ added: true, changed: true });
    expect(await correct('100', 'USD')).toMatchObject({ added: false, changed: false });
    expect(m.offer).toMatchObject({ price: '100.0000', currency: 'USD' });
    expect(await m.history()).toEqual(['2026-11-20 100 USD', `2026-11-20 ${amount} ${currency}`, '2026-11-20 100 USD']);
  });

  it('una observación atrasada entra en su sitio y no cambia el precio vigente', async () => {
    const m = setup();
    await m.observe('2026-12-01', '20');
    expect(await m.observe('2026-11-25', '18')).toEqual({ added: true, changed: false, late: true, usdMissing: false });
    expect(await m.history()).toEqual(['2026-11-25 18 USD', '2026-12-01 20 USD']);
    expect(m.offer.price).toBe('20.0000');
    expect(ymd(m.offer.lastSeenAt)).toBe('2026-12-01');
  });

  it('atrasada respecto al último día en que se vio sin cambios: el vigente se conserva y el historial termina en él', async () => {
    const m = setup();
    await m.observe('2026-12-01', '100');
    await m.observe('2026-12-10', '100');
    expect(await m.observe('2026-12-05', '90')).toMatchObject({ added: true, changed: false, late: true });
    expect(m.offer.price).toBe('100.0000');
    expect(await m.history()).toEqual(['2026-12-01 100 USD', '2026-12-05 90 USD', '2026-12-10 100 USD']);
    // Y repetirla no vuelve a añadir.
    await m.observe('2026-12-05', '90');
    expect(m.rows).toHaveLength(3);
  });

  it.each([['de una en una', false], ['en un lote', true]])('oferta creada sin precio y precios de días anteriores (%s): manda el más reciente y no se inventan filas', async (_, batch) => {
    const m = setup();
    Object.assign(m.offer, { firstSeenAt: seenAt('2026-12-20'), lastSeenAt: seenAt('2026-12-20') });
    const list = [['2026-12-01', '100'], ['2026-12-10', '120'], ['2026-12-05', '90']];
    if (batch) await m.svc.observeMany(m.tx, list.map(([date, amount]) => ({ offer: { id: 'o1' }, obs: { date, amount, currency: 'USD' } })));
    else for (const [date, amount] of list) await m.observe(date, amount);
    expect(await m.history()).toEqual(['2026-12-01 100 USD', '2026-12-05 90 USD', '2026-12-10 120 USD']);
    expect(m.offer.price).toBe('120.0000');
    expect([ymd(m.offer.firstSeenAt), ymd(m.offer.lastSeenAt)]).toEqual(['2026-12-01', '2026-12-10']);
  });

  it('un lote desordenado deja el mismo historial que ordenado, con cada resultado en su sitio', async () => {
    const m = setup();
    const list = [['2026-11-27', '115'], ['2026-11-20', '130'], ['2026-11-23', '125'], ['2026-11-20', '130']];
    const res = await m.svc.observeMany(m.tx, list.map(([date, amount]) => ({ offer: { id: 'o1' }, obs: { date, amount, currency: 'USD' } })));
    expect(await m.history()).toEqual(['2026-11-20 130 USD', '2026-11-23 125 USD', '2026-11-27 115 USD']);
    expect(res.map((r) => r.added)).toEqual([true, false, true, true]);
    expect(m.offer.price).toBe('115.0000');
  });

  it.each([['con ejecución', 'run1'], ['sin ella', undefined]])('repetir un lote con dos precios del mismo día no cambia el vigente (%s)', async (_, runId) => {
    const m = setup();
    await m.observe('2026-11-20', '120');
    const batch = () => m.svc.observeMany(m.tx, ['120', '100'].map((amount) => ({ offer: { id: 'o1' }, obs: { date: '2026-11-21', amount, currency: 'USD', runId } })));
    expect(await batch()).toMatchObject([{ added: false, changed: false }, { added: true, changed: true }]);
    for (let i = 0; i < 2; i++) expect((await batch()).some((r) => r.added || r.changed)).toBe(false);
    expect(m.offer.price).toBe('100.0000');
    expect(await m.history()).toEqual(['2026-11-20 120 USD', '2026-11-21 100 USD']);
  });

  it('una oferta que no existe da 404 y una observación mala detiene el lote antes de escribir', async () => {
    const m = setup();
    await expect(m.svc.observe(m.tx, { id: 'otra' }, { amount: '1', currency: 'USD', date: '2026-11-20' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const good = { offer: { id: 'o1' }, obs: { amount: '1', currency: 'USD', date: '2026-11-20' } };
    await expect(m.svc.observeMany(m.tx, [good, { ...good, obs: { ...good.obs, amount: 'x' } }])).rejects.toMatchObject({ code: 'OFFER_PRICE_INVALID' });
    await expect(m.svc.observeMany(m.tx, Array.from({ length: OBSERVE_MAX + 1 }, () => good))).rejects.toThrow(/hasta/);
    expect(m.rows).toHaveLength(0);
  });
});

describe('OfferPriceService.observe: USD', () => {
  it('CUP: tasa del día de la observación, y se guardan tasa, fecha y serie', async () => {
    const m = setup({ '2026-11-01': '925', '2026-12-01': '1000' });
    await m.observe('2026-11-22', '11100', 'CUP');
    await m.observe('2026-12-02', '12000', 'CUP');
    expect(m.rows.map((r) => [r.amountUsd, r.rate, ymd(r.rateDate!), r.rateSeries])).toEqual([
      ['12.0000', '0.0010810811', '2026-11-01', 'mercado'],
      ['12.0000', '0.0010000000', '2026-12-01', 'mercado'],
    ]);
  });

  it('divide por la tasa guardada, sin arrastrar el redondeo de la inversa', async () => {
    const m = setup({ '2026-11-01': '3' });
    await m.observe('2026-11-22', '90000000000000', 'CUP');
    expect(m.rows[0].amountUsd).toBe('30000000000000.0000');
  });

  it('un instante cuenta como su día en Cuba, no en UTC', async () => {
    const m = setup({ '2026-11-01': '925', '2026-12-02': '1000' });
    // 02:00 UTC del día 2 son las 21:00 del día 1 en La Habana.
    await m.observe(new Date('2026-12-02T02:00:00.000Z'), '925', 'CUP');
    expect(ymd(m.rows[0].date)).toBe('2026-12-01');
    expect(m.rows[0].amountUsd).toBe('1.0000');
  });

  it('sin tasa: se guarda sin USD y marcado; si la tasa llega después, el vigente la toma y la fila no se corrige', async () => {
    const rates: Record<string, string> = {};
    const m = setup(rates);
    expect(await m.observe('2026-11-22', '11100', 'CUP')).toEqual({ added: true, changed: true, late: false, usdMissing: true });
    expect(m.rows[0]).toMatchObject({ amountUsd: null, rate: null, rateDate: null, rateSeries: null, currency: 'CUP' });
    expect(m.offer).toMatchObject({ price: '11100.0000', usd: null });
    rates['2026-11-01'] = '925';
    expect(await m.observe('2026-11-22', '11100', 'CUP')).toMatchObject({ added: false, usdMissing: false });
    expect(m.offer.usd).toBe('12.0000');
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0].amountUsd).toBeNull();
  });

  it('un resultado que no cabe o que se queda en cero no se guarda como USD', async () => {
    const tiny = setup();
    await tiny.observe('2026-11-22', '0.0001', 'CUP');
    expect(tiny.rows[0].amountUsd).toBeNull();
    const huge = setup({ '2026-11-01': '0.0001' });
    await huge.observe('2026-11-22', '99999999999999', 'CUP');
    expect(huge.rows[0].amountUsd).toBeNull();
  });

  it('otro error de las tasas no se traga', async () => {
    const m = setup();
    m.rate.convert.mockRejectedValueOnce(new Error('base caída'));
    await expect(m.observe('2026-11-22', '1', 'CUP')).rejects.toThrow('base caída');
  });

  it('en un lote, cada moneda y día se consulta una vez', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `o${i}`);
    const m = setup(undefined, ids);
    await m.svc.observeMany(m.tx, ids.map((id, i) => ({ offer: { id }, obs: { amount: String(1000 + i), currency: 'CUP', date: '2026-11-22' } })));
    expect(m.rows).toHaveLength(50);
    expect(m.rate.convert).toHaveBeenCalledTimes(1);
  });
});

describe('checkObservation', () => {
  const NOW = new Date('2026-12-02T02:00:00.000Z');
  const check = (o: Partial<Observation>) => checkObservation({ amount: '10', currency: 'USD', date: '2026-11-20', ...o }, NOW);

  it('redondea a 4 decimales lo que trae más, también con más de 8', () => {
    expect(check({ amount: '12.123456789' }).amount.toFixed(4)).toBe('12.1235');
    expect(check({ amount: '99999999999999.9999' }).amount.toFixed(4)).toBe('99999999999999.9999');
  });

  it.each(['0', '0.00001', '-1', '1e5', 'NaN', '', ' 5', '1,5', '123456789012345', '99999999999999.99995'])('rechaza el importe «%s»', (amount) => {
    expect(() => check({ amount })).toThrow(expect.objectContaining({ code: 'OFFER_PRICE_INVALID' }));
  });

  it('rechaza monedas y fechas que no lo son, y las futuras en hora de Cuba', () => {
    for (const currency of ['', 'US', '$', 'DOLAR']) expect(() => check({ currency })).toThrow(expect.objectContaining({ code: 'OFFER_CURRENCY_INVALID' }));
    for (const date of ['2026-02-30', '20-11-2026', '2026-11-20T10:00:00Z', new Date('x')]) expect(() => check({ date })).toThrow(expect.objectContaining({ code: 'OFFER_DATE_INVALID' }));
    // En UTC ya es día 2; en Cuba, todavía día 1.
    for (const date of ['1999-12-31', '2026-12-02', '2062-01-01']) expect(() => check({ date })).toThrow(expect.objectContaining({ code: 'OFFER_DATE_RANGE' }));
    expect(check({ date: '2026-12-01' }).day).toBe('2026-12-01');
  });
});

describe('OfferPriceService: auditoría', () => {
  const ctx = { tenantId: 't1', userId: 'u1' } as RequestCtx;

  it('en un trabajador deja un evento del sistema por llamada, solo si algo cambió', async () => {
    const m = setup();
    await m.observe('2026-11-20', '10', 'USD', 'run1');
    await m.observe('2026-11-21', '10', 'USD', 'run2');
    expect(m.record).toHaveBeenCalledOnce();
    expect(m.record).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', actorType: 'SYSTEM', origin: 'SISTEMA', action: 'ofertas.precios.registrar', entityType: 'scrape_run', entityId: 'run1', after: { observaciones: 1, filas: 1, cambios: 1, atrasadas: 0, sinUsd: 0, offerId: 'o1' } }),
      m.tx,
    );
  });

  it('en una petición, o si el trabajador audita con writeScope, no lo repite', async () => {
    const m = setup();
    await requestScope.run(ctx, () => m.observe('2026-11-20', '10'));
    await writeScope.run({ tenantId: 't1', tx: m.tx, audit: {} }, () => m.observe('2026-11-21', '11'));
    expect(m.rows).toHaveLength(2);
    expect(m.record).not.toHaveBeenCalled();
  });
});

describe('OfferPriceService.previewMany: qué pasaría', () => {
  const T = 't1';
  const obs = (list: string[]) => list.map((l) => l.split(' ')).map(([date, amount, currency = 'USD']) => ({ amount, currency, date }));

  it('dice lo mismo que observeMany y no escribe ni audita', async () => {
    const lists = [
      ['2026-11-20 130', '2026-11-23 125', '2026-11-27 115', '2026-11-30 115'],
      ['2026-11-30 115', '2026-11-25 90', '2026-11-20 130'],
      ['2026-10-01 11100 CUP', '2026-12-02 11100 CUP', '2026-12-02 9000 CUP'],
    ];
    for (const list of lists) {
      const m = setup();
      await m.observe('2026-11-23', '125');
      const before = JSON.stringify([m.rows, [...m.offers.values()]]);
      m.record.mockClear();
      const items = obs(list).map((o) => ({ offer: { id: 'o1' }, obs: o }));
      const expected = await m.svc.previewMany(m.tx, T, items);
      expect(JSON.stringify([m.rows, [...m.offers.values()]])).toBe(before);
      expect(m.record).not.toHaveBeenCalled();
      expect(await m.svc.observeMany(m.tx, items)).toEqual(expected);
    }
  });

  it('admite ofertas que aún no existen, con el día en que se crearían', async () => {
    const m = setup(undefined, []);
    const items = obs(['2026-11-20 10', '2026-11-21 10', '2026-11-22 12']).map((o) => ({ offer: { id: 'nueva', newOn: '2026-11-20' }, obs: o }));
    expect((await m.svc.previewMany(m.tx, T, items)).map((r) => r.added)).toEqual([true, false, true]);
    await expect(m.svc.previewMany(m.tx, T, [{ offer: { id: 'nadie' }, obs: obs(['2026-11-20 1'])[0] }])).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
