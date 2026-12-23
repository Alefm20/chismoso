import { Prisma } from '../../generated/prisma/client.js';
import { diffPct, directionOf, medianOf, percent, positionOf, rangeOf, ratesOf, rowsFor, viewOn, type Counted, type StudyOffer } from './study-figures.js';

const D = (v: string) => new Prisma.Decimal(v);
let n = 0;
const offer = (over: Partial<StudyOffer> = {}): StudyOffer => ({
  id: `o${++n}`, sellerKey: `s${n}`, competitorId: null, channelId: 'c', marketId: 'm', categoryId: 'cat', masterId: 'p', qty: D('500'),
  dubious: false, available: true, firstSeenOn: '2026-12-01', lastSeenOn: '2026-12-20', price: D('100'), priceUsd: D('100'), rate: null, history: [], ...over,
});
const at = (usd: string, over: Partial<StudyOffer> = {}): Counted => ({ ...offer(over), usd: D(usd) });
const TODAY = '2026-12-23';

describe('mínimo, mediana y máximo', () => {
  it('mediana y no media: 100, 110, 120 y 900 dan 115 (la media sería 307,50)', () => {
    expect(rangeOf(['900', '100', '120', '110'].map(D))).toEqual({ status: 'OK', offers: 4, min: '100.0000', median: '115.0000', max: '900.0000' });
    expect(medianOf(['30', '10', '20'].map(D))!.toString()).toBe('20');
  });

  it('con menos de 3 ofertas, datos insuficientes y ninguna cifra', () => {
    expect(rangeOf(['100', '200'].map(D))).toEqual({ status: 'DATOS_INSUFICIENTES', offers: 2, min: null, median: null, max: null });
    expect(rangeOf([]).status).toBe('DATOS_INSUFICIENTES');
    expect(rangeOf(['1', '2', '3'].map(D)).status).toBe('OK');
  });
});

describe('porcentajes', () => {
  it('cambio, reparto y posición', () => {
    // (110 - 100) / 100 = 10 % · (90 - 120) / 120 = -25 % · 1/3 = 33,33 %
    expect(diffPct('110.0000', '100.0000')).toBe(10);
    expect(diffPct('90', '120')).toBe(-25);
    expect(diffPct('5', '0')).toBeNull();
    expect(percent(1, 3)).toBe(33.33);
    expect(percent(0, 0)).toBe(0);
    expect([1, 0.99, -0.99, -1].map(directionOf)).toEqual(['SUBE', 'ESTABLE', 'ESTABLE', 'BAJA']);
    expect([5, 5.01, -5, -5.01].map(positionOf)).toEqual(['EN_LINEA', 'POR_ENCIMA', 'EN_LINEA', 'POR_DEBAJO']);
  });
});

describe('tasas', () => {
  it('dice serie y fechas de las convertidas, y nada si todo estaba en USD', () => {
    const rate = (day: string) => offer({ rate: { series: 'MERCADO', day } });
    expect(ratesOf([offer(), rate('2026-12-20'), rate('2026-12-02')])).toEqual({ offers: 2, series: ['MERCADO'], from: '2026-12-02', to: '2026-12-20' });
    expect(ratesOf([offer()])).toBeNull();
  });
});

describe('cómo estaba el mercado un día', () => {
  it('las dudosas, agotadas y sin precio no cuentan, y se dice por qué', () => {
    const view = viewOn([offer(), offer({ dubious: true }), offer({ available: false }), offer({ price: null, priceUsd: null }), offer({ priceUsd: null })], TODAY, TODAY);
    expect(view.counted).toHaveLength(1);
    expect(view.excluded.map((e) => e.reason)).toEqual(['DUDOSA', 'AGOTADA', 'SIN_PRECIO', 'SIN_USD']);
  });

  it('un día pasado usa el precio de entonces, no el de hoy', () => {
    const o = offer({ priceUsd: D('130'), history: [{ day: '2026-12-01', usd: D('100') }, { day: '2026-12-10', usd: D('120') }, { day: '2026-12-20', usd: D('130') }] });
    const usdOn = (day: string) => viewOn([o], day, TODAY).counted.map((c) => c.usd.toString());
    expect(usdOn('2026-11-30')).toEqual([]);
    expect(usdOn('2026-12-09')).toEqual(['100']);
    expect(usdOn('2026-12-10')).toEqual(['120']);
    expect(usdOn(TODAY)).toEqual(['130']);
  });

  it('una oferta que ya no está cuenta hasta el último día en que se vio', () => {
    const gone = offer({ available: false, lastSeenOn: '2026-12-15', history: [{ day: '2026-12-01', usd: D('100') }] });
    expect(viewOn([gone], '2026-12-15', TODAY).counted).toHaveLength(1);
    expect(viewOn([gone], '2026-12-16', TODAY).counted).toHaveLength(0);
  });
});

describe('filas de un día', () => {
  it('producto con precio y medida; categoría solo por medida; competencia solo recuento', () => {
    const rows = rowsFor([
      at('100', { competitorId: 'A', sellerKey: 'A' }), at('110', { competitorId: 'A', sellerKey: 'A' }), at('150'),
      // Otro producto de la misma categoría: 300 / 1000 = 0,30 USD/W.
      at('300', { masterId: 'q', qty: D('1000') }),
      at('80', { masterId: null, qty: null }),
    ], new Set());
    const pick = (over: object) => rows.filter((r) => Object.entries(over).every(([k, v]) => r[k as keyof typeof r] === v));
    expect(pick({ categoryId: null, competitorId: null })).toEqual([expect.objectContaining({ marketId: 'm', offers: 5, sellers: 4, medianUsd: null, medianUnitUsd: null })]);
    // Por medida: 0,20 · 0,22 · 0,30 · 0,30 → mediana (0,22 + 0,30) / 2 = 0,26.
    expect(pick({ categoryId: 'cat', masterProductId: null, competitorId: null })).toEqual([expect.objectContaining({ offers: 5, medianUsd: null, minUnitUsd: '0.200000', medianUnitUsd: '0.260000', maxUnitUsd: '0.300000' })]);
    expect(pick({ masterProductId: 'p' })).toEqual([expect.objectContaining({ offers: 3, sellers: 2, minUsd: '100.0000', medianUsd: '110.0000', maxUsd: '150.0000', medianUnitUsd: '0.220000' })]);
    expect(pick({ masterProductId: 'q' })).toEqual([expect.objectContaining({ offers: 1, medianUsd: null, medianUnitUsd: null })]);
    expect(pick({ competitorId: 'A' }).map((r) => [r.categoryId, r.offers, r.medianUsd])).toEqual([[null, 2, null], ['cat', 2, null]]);
    expect(new Set(rows.map((r) => [r.marketId, r.categoryId, r.masterProductId, r.competitorId].join())).size).toBe(rows.length);
  });

  it('«por unidad» no se resume por categoría: mezclaría productos distintos', () => {
    const rows = rowsFor(['1', '2', '3'].map((v) => at(v, { qty: D('1') })), new Set(['cat']));
    expect(rows.find((r) => r.categoryId === 'cat' && !r.masterProductId)!.medianUnitUsd).toBeNull();
    expect(rows.find((r) => r.masterProductId === 'p')!.medianUnitUsd).toBe('2.000000');
  });
});
