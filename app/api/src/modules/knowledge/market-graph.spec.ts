import { buildMarketGraph, safeText, type MarketData } from './market-graph.js';
import { moveTo, screenHistory } from './screen.js';
import { LAYER_BY_TYPE, NODE_TYPES } from './knowledge.catalog.js';

const base: MarketData = {
  tenant: { name: 'Empresa' },
  markets: [{ id: 'm1', name: 'Energía' }, { id: 'm2', name: 'Sin usar' }],
  categories: [{ id: 'c0', name: 'Energía solar', marketId: 'm1', parentId: null }, { id: 'c1', name: 'Paneles', marketId: 'm1', parentId: 'c0' }],
  masters: [{ id: 'mp1', brand: 'Sol', model: 'SX-550', categoryId: 'c1' }],
  products: [{ id: 'p1', name: 'Panel 550 W', sku: 'PAN-550', masterProductId: 'mp1' }],
  competitors: [{ id: 'k1', name: 'Tienda Uno', province: 'La Habana', brands: ['SOL', 'Otra'], health: 'OK' }],
  channels: [{ id: 'ch1', name: 'Web de Tienda Uno', type: 'COMPETIDOR', status: 'ACTIVO', health: 'OK', method: 'HTML', competitorId: 'k1' }],
  recipes: [{ id: 'r1', version: 2, channelId: 'ch1', approvedAt: null }],
  offers: [{ id: 'o1', competitorId: 'k1', categoryId: 'c1', masterProductId: 'mp1' }],
  offerPrices: [],
  storePrices: [],
  stats: [],
  reports: [],
};
const change = { id: 'h1', refId: 'o1', day: '2026-12-20', before: '100.0000', beforeCurrency: 'USD', after: '112.5000', afterCurrency: 'USD', pct: '12.5' };
const edges = (d: MarketData) => [...buildMarketGraph(d).edges.keys()];
const labels = (d: MarketData, type: string) => [...buildMarketGraph(d).nodes.values()].filter((n) => n.type === type).map((n) => n.label);

describe('grafo del mercado', () => {
  it('todo tipo tiene capa', () => {
    for (const t of NODE_TYPES) expect(LAYER_BY_TYPE[t], t).toBeTruthy();
  });

  it('une empresa, competencia, productos, categorías, marcas y recogida', () => {
    expect(edges(base).sort()).toEqual([
      'COMPANY_SELF:self|SELLS|PRODUCT:propio:p1',
      'PRODUCT:propio:p1|EQUIVALENT_TO|PRODUCT:mercado:mp1',
      'PRODUCT:mercado:mp1|BELONGS_TO|CATEGORY:c1',
      'CATEGORY:c1|BELONGS_TO|CATEGORY:c0',
      'CATEGORY:c0|BELONGS_TO|MARKET:m1',
      'PRODUCT:mercado:mp1|BELONGS_TO|BRAND:sol',
      'COMPANY_SELF:self|COMPETES_WITH|COMPETITOR:k1',
      'COMPETITOR:k1|SELLS|BRAND:sol',
      'COMPETITOR:k1|SELLS|BRAND:otra',
      'CHANNEL:ch1|BELONGS_TO|COMPETITOR:k1',
      'RECIPE:r1|READS_FROM|CHANNEL:ch1',
      'COMPETITOR:k1|OFFERS|PRODUCT:mercado:mp1',
      'COMPETITOR:k1|OFFERS|CATEGORY:c1',
    ].sort());
    expect(labels(base, 'MARKET')).toEqual(['Energía']); // solo lo que la empresa usa
  });

  it('un cambio de precio dice qué, dónde y cuánto, y cuelga del producto y la competencia', () => {
    const d = { ...base, offerPrices: [{ ...change, title: 'Panel', competitorId: 'k1', categoryId: 'c1', masterProductId: 'mp1' }] };
    expect(labels(d, 'PRICE_EVENT')).toEqual(['Sol SX-550, en Tienda Uno, subió un 12,5 %: de 100 a 112,5 USD']);
    expect(edges(d)).toEqual(expect.arrayContaining(['PRICE_EVENT:h1|CHANGED_PRICE|PRODUCT:mercado:mp1', 'PRICE_EVENT:h1|DERIVED_FROM|COMPETITOR:k1']));
  });

  it('el anuncio de un particular entra sin su título', () => {
    const d = { ...base, offerPrices: [{ ...change, title: 'Panel de Juana Inventada', competitorId: null, categoryId: null, masterProductId: null }, { ...change, id: 'h2', title: 'Vende Juana Inventada', competitorId: null, categoryId: 'c1', masterProductId: null }] };
    expect(JSON.stringify([...buildMarketGraph(d).nodes.values()])).not.toContain('Juana');
    expect(labels(d, 'PRICE_EVENT')[1]).toContain('Un anuncio de Paneles bajó'.replace('bajó', 'subió'));
  });

  it('quita teléfonos y correos de cualquier texto', () => {
    expect(safeText('Tienda  Dos llamar 52345678 o ana@example.com')).toBe('Tienda Dos llamar [teléfono] o [correo]');
    const d = { ...base, competitors: [{ ...base.competitors[0], name: 'Tienda WhatsApp 52345678' }] };
    expect(JSON.stringify([...buildMarketGraph(d).nodes.values()])).not.toContain('52345678');
  });

  it('la tendencia se deduce de la mediana y la respaldan los cambios de precio del plazo', () => {
    const stat = (day: string, medianUsd: number) => ({ day, marketId: 'm1', categoryId: 'c1', masterProductId: 'mp1', medianUsd });
    const d = { ...base, offerPrices: [{ ...change, title: 'x', competitorId: 'k1', categoryId: 'c1', masterProductId: 'mp1' }], stats: [stat('2026-12-22', 110), stat('2026-12-01', 100)] };
    const trend = [...buildMarketGraph(d).nodes.values()].find((n) => n.type === 'TREND');
    expect(trend).toMatchObject({ status: 'INFERRED', label: 'Sol SX-550: el precio ofertado subió un 10 % en 21 días' });
    expect(edges(d)).toEqual(expect.arrayContaining(['TREND:m1:c1:mp1|DERIVED_FROM|PRODUCT:mercado:mp1', 'PRICE_EVENT:h1|SUPPORTS|TREND:m1:c1:mp1']));
    expect(labels({ ...base, stats: [stat('2026-12-01', 100), stat('2026-12-22', 104)] }, 'TREND')).toEqual([]);
  });

  it('un informe del asistente nunca entra como confirmado', () => {
    const report = { id: 'i1', title: 'Informe', marketId: 'm1', from: '2026-12-01', to: '2026-12-22', userId: null };
    const node = (createdBy: 'AGENTE' | 'PERSONA') => buildMarketGraph({ ...base, reports: [{ ...report, createdBy }] }).nodes.get('REPORT:i1');
    expect(node('AGENTE')).toMatchObject({ status: 'INFERRED', origin: 'AGENT' });
    expect(node('PERSONA')).toMatchObject({ status: 'CONFIRMED', origin: 'USER' });
  });
});

describe('lo que la persona está viendo', () => {
  const [a, b] = ['3f1c1c1e-0000-4000-8000-000000000001', '3f1c1c1e-0000-4000-8000-000000000002'];
  it('solo cuenta como cambio ver otra cosa concreta, y recuerda lo visto', () => {
    const first = moveTo({}, { competitorId: a })!;
    expect(first.seen).toEqual([{ type: 'competitor', id: a }]);
    expect(moveTo(first, { competitorId: a })).toBeNull();
    expect(moveTo(first, {})).toBeNull();
    expect(moveTo(first, undefined)).toBeNull();
    expect(screenHistory(moveTo(first, { productId: b }))).toEqual([{ type: 'competitor', id: a }, { type: 'product', id: b }]);
  });
});
