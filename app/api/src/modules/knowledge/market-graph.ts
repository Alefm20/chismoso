// Qué nodos y relaciones del mercado debe tener el cerebro, a partir de lo que hay en las
// tablas. Función pura: la misma entrada da siempre lo mismo.
//
// Aquí se decide qué texto entra. Nunca entran contactos, teléfonos ni el nombre de un
// particular: del vendedor no se lee nada, y el título de un anuncio solo se usa si es de
// una competencia registrada y con los teléfonos tapados.
import type { KnowledgeOrigin, KnowledgeStatus, CreatedByKind } from '../../generated/prisma/enums.js';
import { maskPhones } from '../market/phone-mask.js';
import { normalizeKey, type NodeType, type Relation } from './knowledge.catalog.js';

/** Un cambio de precio entra en el cerebro desde este porcentaje; el historial completo vive en su tabla. */
export const PRICE_EVENT_MIN_PCT = 5;
const TREND_MIN_DAYS = 7;

export type GraphValue = Record<string, string | number | null | string[]>;
export interface GraphNode {
  type: NodeType;
  key: string;
  label: string;
  value: GraphValue;
  status: KnowledgeStatus;
  origin: KnowledgeOrigin;
  refEntityType: string | null;
  refEntityId: string | null;
  userId: string | null;
  /** Cuándo pasó; por defecto, cuando se guarda. */
  validFrom?: Date;
}
export interface GraphEdge {
  from: string;
  to: string;
  relation: Relation;
  evidenceId: string | null;
}
export interface Graph {
  nodes: Map<string, GraphNode>;
  edges: Map<string, GraphEdge>;
}

export interface PriceChange {
  id: string;
  /** Oferta o producto de nuestra tienda. */
  refId: string;
  day: string;
  before: string;
  beforeCurrency: string;
  after: string;
  afterCurrency: string;
  /** Con signo y un decimal. */
  pct: string;
}

export interface MarketData {
  tenant: { name: string };
  markets: { id: string; name: string }[];
  categories: { id: string; name: string; marketId: string; parentId: string | null }[];
  masters: { id: string; brand: string; model: string; categoryId: string }[];
  products: { id: string; name: string; sku: string; masterProductId: string | null }[];
  competitors: { id: string; name: string; province: string | null; brands: string[]; health: string | null }[];
  channels: { id: string; name: string; type: string; status: string; health: string | null; method: string | null; competitorId: string | null }[];
  recipes: { id: string; version: number; channelId: string; approvedAt: Date | null }[];
  /** Ofertas vigentes de una competencia. */
  offers: { id: string; competitorId: string; categoryId: string | null; masterProductId: string | null }[];
  offerPrices: (PriceChange & { title: string; competitorId: string | null; categoryId: string | null; masterProductId: string | null })[];
  storePrices: (PriceChange & { tenantProductId: string })[];
  stats: { day: string; marketId: string; categoryId: string | null; masterProductId: string | null; medianUsd: number }[];
  reports: { id: string; title: string; marketId: string | null; from: string; to: string; createdBy: CreatedByKind; userId: string | null }[];
}

export const idOf = (type: NodeType, key: string) => `${type}:${key}`;
export const productKey = (tenantProductId: string) => `propio:${tenantProductId}`;
export const masterKey = (masterProductId: string) => `mercado:${masterProductId}`;

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g;
/** Texto de una web, un archivo o una persona, sin teléfonos ni correos y en una línea. */
export const safeText = (text: string, field: 'text' | 'reference' = 'text') =>
  maskPhones(text.replace(/\s+/g, ' ').trim(), field).replace(EMAIL, '[correo]').slice(0, 200);

const number = (n: string) => String(Number(n)).replace('.', ',');
const variation = (pct: string) => `${Number(pct) < 0 ? 'bajó' : 'subió'} un ${number(pct.replace('-', ''))} %`;
const money = (p: PriceChange) =>
  p.beforeCurrency === p.afterCurrency ? `de ${number(p.before)} a ${number(p.after)} ${p.afterCurrency}` : `de ${number(p.before)} ${p.beforeCurrency} a ${number(p.after)} ${p.afterCurrency}`;

export class GraphBuilder implements Graph {
  readonly nodes = new Map<string, GraphNode>();
  readonly edges = new Map<string, GraphEdge>();

  node(type: NodeType, key: string, label: string, over: Partial<Omit<GraphNode, 'type' | 'key' | 'label'>> = {}) {
    const id = idOf(type, key);
    this.nodes.set(id, { type, key, label, value: {}, status: 'CONFIRMED', origin: 'SYSTEM', refEntityType: null, refEntityId: null, userId: null, ...over });
    return id;
  }
  /** `ref`: la entidad de la que sale, que es también su clave. */
  entity(type: NodeType, refEntityType: string, id: string, label: string, over: Parameters<GraphBuilder['node']>[3] = {}) {
    return this.node(type, id, label, { refEntityType, refEntityId: id, ...over });
  }
  edge(from: string, relation: Relation, to: string, evidenceId: string | null = null) {
    const id = `${from}|${relation}|${to}`;
    if (from !== to && !this.edges.has(id)) this.edges.set(id, { from, relation, to, evidenceId });
  }
}

export function buildMarketGraph(d: MarketData): Graph {
  const g = new GraphBuilder();
  const self = g.node('COMPANY_SELF', 'self', safeText(d.tenant.name));

  // El catálogo es común a todas las empresas: entra solo lo que esta usa.
  const categories = new Map(d.categories.map((c) => [c.id, c]));
  const markets = new Map(d.markets.map((m) => [m.id, m]));
  const masters = new Map(d.masters.map((m) => [m.id, m]));
  const market = (id: string | null): string | null => {
    const m = id ? markets.get(id) : undefined;
    return m ? g.entity('MARKET', 'Market', m.id, safeText(m.name)) : null;
  };
  const category = (id: string | null): string | null => {
    const c = id ? categories.get(id) : undefined;
    if (!c) return null;
    const known = idOf('CATEGORY', c.id);
    if (g.nodes.has(known)) return known;
    g.entity('CATEGORY', 'Category', c.id, safeText(c.name));
    const parent = category(c.parentId) ?? market(c.marketId);
    if (parent) g.edge(known, 'BELONGS_TO', parent);
    return known;
  };
  const brand = (name: string): string | null => {
    const label = safeText(name, 'reference');
    const key = normalizeKey(label);
    if (!key) return null;
    return g.nodes.has(idOf('BRAND', key)) ? idOf('BRAND', key) : g.node('BRAND', key, label);
  };
  const master = (id: string | null): string | null => {
    const m = id ? masters.get(id) : undefined;
    if (!m) return null;
    const known = idOf('PRODUCT', masterKey(m.id));
    if (g.nodes.has(known)) return known;
    g.node('PRODUCT', masterKey(m.id), safeText(`${m.brand} ${m.model}`, 'reference'), { refEntityType: 'MasterProduct', refEntityId: m.id, value: { propio: 'no' } });
    const cat = category(m.categoryId);
    if (cat) g.edge(known, 'BELONGS_TO', cat);
    const b = brand(m.brand);
    if (b) g.edge(known, 'BELONGS_TO', b);
    return known;
  };

  for (const p of d.products) {
    const id = g.node('PRODUCT', productKey(p.id), safeText(p.name), {
      refEntityType: 'TenantProduct', refEntityId: p.id, value: { propio: 'sí', sku: safeText(p.sku, 'reference') },
    });
    g.edge(self, 'SELLS', id);
    const same = master(p.masterProductId);
    if (same) g.edge(id, 'EQUIVALENT_TO', same);
  }

  for (const c of d.competitors) {
    // Sin contactos, web ni condiciones de pago o entrega: son textos libres donde suele haber nombres y teléfonos.
    const id = g.entity('COMPETITOR', 'Competitor', c.id, safeText(c.name), { value: { provincia: c.province && safeText(c.province), lectura: c.health } });
    g.edge(self, 'COMPETES_WITH', id);
    for (const name of c.brands) {
      const b = brand(name);
      if (b) g.edge(id, 'SELLS', b);
    }
  }
  const competitor = (id: string | null) => (id && g.nodes.has(idOf('COMPETITOR', id)) ? idOf('COMPETITOR', id) : null);

  for (const c of d.channels) {
    const id = g.entity('CHANNEL', 'SourceChannel', c.id, safeText(c.name), { value: { tipo: c.type, estado: c.status, salud: c.health, metodo: c.method } });
    const owner = competitor(c.competitorId);
    if (owner) g.edge(id, 'BELONGS_TO', owner);
  }
  for (const r of d.recipes) {
    const channel = idOf('CHANNEL', r.channelId);
    const of = g.nodes.get(channel);
    if (!of) continue;
    const id = g.entity('RECIPE', 'Strategy', r.id, `Receta ${r.version} de ${of.label}`, { value: { version: r.version, aprobada: r.approvedAt?.toISOString() ?? null } });
    g.edge(id, 'READS_FROM', channel);
  }

  for (const o of d.offers) {
    const who = competitor(o.competitorId);
    if (!who) continue;
    for (const what of [master(o.masterProductId), category(o.categoryId)]) if (what) g.edge(who, 'OFFERS', what, o.id);
  }

  const events: { id: string; product: string; day: string }[] = [];
  const priceEvent = (p: PriceChange, refEntityType: string, name: string, products: (string | null)[], source: string | null) => {
    const id = g.node('PRICE_EVENT', p.id, `${name} ${variation(p.pct)}: ${money(p)}`, {
      origin: 'ACTIVITY', refEntityType, refEntityId: p.refId, validFrom: new Date(`${p.day}T12:00:00.000Z`),
      value: { dia: p.day, antes: p.before, monedaAntes: p.beforeCurrency, ahora: p.after, monedaAhora: p.afterCurrency, cambioPct: p.pct },
    });
    for (const product of products) {
      if (!product) continue;
      g.edge(id, 'CHANGED_PRICE', product);
      events.push({ id, product, day: p.day });
    }
    if (source) g.edge(id, 'DERIVED_FROM', source);
  };
  for (const p of d.offerPrices) {
    const who = competitor(p.competitorId);
    const what = master(p.masterProductId) ?? category(p.categoryId);
    // Un anuncio sin competencia puede ser de un particular: su título no entra.
    const name = p.masterProductId && what ? g.nodes.get(what)!.label : who ? safeText(p.title) : what ? `Un anuncio de ${g.nodes.get(what)!.label}` : 'Un anuncio sin clasificar';
    priceEvent(p, 'Offer', who ? `${name}, en ${g.nodes.get(who)!.label},` : name, [what], who);
  }
  for (const p of d.storePrices) {
    const own = g.nodes.get(idOf('PRODUCT', productKey(p.tenantProductId)));
    if (own) priceEvent(p, 'StoreProduct', `${own.label}, en nuestra tienda,`, [idOf('PRODUCT', own.key)], self);
  }

  // Tendencia: mediana de lo ofertado, del primer al último día leídos dentro del plazo.
  const series = new Map<string, MarketData['stats']>();
  for (const s of d.stats) {
    const key = `${s.marketId}:${s.categoryId ?? '-'}:${s.masterProductId ?? '-'}`;
    const rows = series.get(key);
    if (rows) rows.push(s);
    else series.set(key, [s]);
  }
  for (const [key, rows] of series) {
    rows.sort((a, b) => a.day.localeCompare(b.day));
    const [first, last] = [rows[0], rows.at(-1)!];
    const days = Math.round((Date.parse(last.day) - Date.parse(first.day)) / 86_400_000);
    if (days < TREND_MIN_DAYS || first.medianUsd <= 0) continue;
    const pct = ((last.medianUsd - first.medianUsd) / first.medianUsd) * 100;
    if (Math.abs(pct) < PRICE_EVENT_MIN_PCT) continue;
    const about = master(last.masterProductId) ?? category(last.categoryId) ?? market(last.marketId);
    if (!about) continue;
    const id = g.node('TREND', key, `${g.nodes.get(about)!.label}: el precio ofertado ${variation(pct.toFixed(1))} en ${days} días`, {
      status: 'INFERRED', value: { desde: first.day, hasta: last.day, medianaUsdAntes: first.medianUsd, medianaUsdAhora: last.medianUsd, cambioPct: pct.toFixed(1) },
    });
    g.edge(id, 'DERIVED_FROM', about);
    for (const e of events) if (e.product === about && e.day >= first.day && e.day <= last.day) g.edge(e.id, 'SUPPORTS', id);
  }

  for (const r of d.reports) {
    const agent = r.createdBy === 'AGENTE';
    const id = g.entity('REPORT', 'MarketReport', r.id, safeText(r.title), {
      value: { desde: r.from, hasta: r.to }, status: agent ? 'INFERRED' : 'CONFIRMED', origin: agent ? 'AGENT' : 'USER', userId: r.userId,
    });
    const about = market(r.marketId);
    if (about) g.edge(id, 'DERIVED_FROM', about);
  }
  return g;
}
