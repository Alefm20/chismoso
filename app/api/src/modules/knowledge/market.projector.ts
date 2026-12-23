import { Injectable } from '@nestjs/common';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { toolDef } from '../assistant/tools/tool-catalog.js';
import { DEFAULT_TZ, fromDay, todayIn } from '../fx/exchange-rate.service.js';
import { GraphSync, type SyncResult } from './graph-sync.service.js';
import type { NodeType, Relation } from './knowledge.catalog.js';
import { buildMarketGraph, GraphBuilder, idOf, PRICE_EVENT_MIN_PCT, productKey, type MarketData, type PriceChange } from './market-graph.js';
import { screenHistory } from './screen.js';

const DAY_MS = 86_400_000;
/** Cambios de precio y actividad que se recuerdan; lo anterior queda obsoleto en el cerebro y sigue en su tabla. */
const MEMORY_DAYS = 365;
const TREND_DAYS = 30;

const MARKET = {
  types: ['COMPANY_SELF', 'COMPETITOR', 'PRODUCT', 'CATEGORY', 'BRAND', 'MARKET', 'CHANNEL', 'RECIPE', 'PRICE_EVENT', 'TREND', 'REPORT'],
  relations: ['OFFERS', 'EQUIVALENT_TO', 'BELONGS_TO', 'COMPETES_WITH', 'SELLS', 'READS_FROM', 'CHANGED_PRICE', 'SUPPORTS', 'DERIVED_FROM'],
} satisfies { types: NodeType[]; relations: Relation[] };
const ACTIVITY = { types: ['CONVERSATION', 'DECISION'], relations: ['MENTIONS'] } satisfies { types: NodeType[]; relations: Relation[] };

/**
 * Lleva al cerebro lo que hay en las tablas de mercado, tienda y estudio (`syncMarket`) y
 * las conversaciones y decisiones (`syncActivity`). Cada pasada calcula el grafo entero y
 * escribe solo las diferencias: sirve igual para un cambio que para reconstruirlo todo.
 */
@Injectable()
export class MarketProjector {
  constructor(
    private readonly db: TenantDb,
    private readonly sync: GraphSync,
  ) {}

  async syncMarket(tenantId: string): Promise<SyncResult> {
    const data = await this.db.run(tenantId, (tx) => this.read(tx, tenantId));
    return this.sync.apply(tenantId, buildMarketGraph(data), MARKET);
  }

  private async read(tx: TenantTx, tenantId: string): Promise<MarketData> {
    const now = Date.now();
    const live = { tenantId, archivedAt: null };
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } });
    const markets = await tx.market.findMany({ where: { archivedAt: null }, select: { id: true, name: true } });
    const categories = await tx.category.findMany({ where: { archivedAt: null }, select: { id: true, name: true, marketId: true, parentId: true } });
    const products = await tx.tenantProduct.findMany({ where: live, select: { id: true, name: true, sku: true, masterProductId: true } });
    const competitors = await tx.competitor.findMany({ where: live, select: { id: true, name: true, province: true, brands: true, health: true } });
    const channels = await tx.sourceChannel.findMany({ where: live, select: { id: true, name: true, type: true, status: true, health: true, method: true, competitorId: true } });
    const recipes = await tx.strategy.findMany({ where: { ...live, isActive: true }, select: { id: true, version: true, channelId: true, approvedAt: true } });
    const confirmed = { where: { status: 'CONFIRMADO' as const }, take: 1, select: { masterProductId: true } };
    const offers = await tx.offer.findMany({
      where: { ...live, kind: 'OFERTA', available: true, competitorId: { not: null } },
      select: { id: true, competitorId: true, categoryId: true, matches: confirmed },
      orderBy: { id: 'asc' },
    });

    const since = new Date(now - MEMORY_DAYS * DAY_MS);
    // Con la misma moneda se comparan los importes; con otra, su valor en USD. Sin él no se sabe cuánto cambió.
    const offerChanges = await tx.$queryRaw<PriceChange[]>`
      WITH h AS (
        SELECT id, offer_id, date, created_at, amount, trim(currency) AS currency, amount_usd,
          lag(amount) OVER w AS prev, trim(lag(currency) OVER w) AS prev_currency, lag(amount_usd) OVER w AS prev_usd
        FROM offer_price_history WHERE tenant_id = ${tenantId}::uuid
        WINDOW w AS (PARTITION BY offer_id ORDER BY date, created_at)
      ), c AS (
        SELECT *, CASE WHEN currency = prev_currency THEN prev ELSE prev_usd END AS a, CASE WHEN currency = prev_currency THEN amount ELSE amount_usd END AS b FROM h
      )
      SELECT id, offer_id AS "refId", to_char(date, 'YYYY-MM-DD') AS day, prev::text AS before, prev_currency AS "beforeCurrency",
        amount::text AS after, currency AS "afterCurrency", round((b - a) * 100 / a, 1)::text AS pct
      FROM c WHERE date >= ${since} AND a > 0 AND abs(b - a) * 100 >= a * ${PRICE_EVENT_MIN_PCT}::int
      ORDER BY date, created_at`;
    const changed = await tx.offer.findMany({
      where: { ...live, kind: 'OFERTA', id: { in: [...new Set(offerChanges.map((c) => c.refId))] } },
      select: { id: true, title: true, competitorId: true, categoryId: true, matches: confirmed },
    });
    const byOffer = new Map(changed.map(({ matches, id, ...o }) => [id, { ...o, masterProductId: matches[0]?.masterProductId ?? null }]));
    const storeChanges = await tx.$queryRaw<(PriceChange & { tenantProductId: string })[]>`
      WITH s AS (
        SELECT id, store_product_id, day, coalesce(sale_price, price) AS amount, trim(currency) AS currency, coalesce(sale_price_usd, price_usd) AS usd
        FROM store_product_snapshot WHERE tenant_id = ${tenantId}::uuid AND coalesce(sale_price, price) IS NOT NULL AND currency IS NOT NULL
      ), h AS (
        SELECT *, lag(amount) OVER w AS prev, lag(currency) OVER w AS prev_currency, lag(usd) OVER w AS prev_usd
        FROM s WINDOW w AS (PARTITION BY store_product_id ORDER BY day)
      ), c AS (
        SELECT *, CASE WHEN currency = prev_currency THEN prev ELSE prev_usd END AS a, CASE WHEN currency = prev_currency THEN amount ELSE usd END AS b FROM h
      )
      SELECT c.id, c.store_product_id AS "refId", to_char(c.day, 'YYYY-MM-DD') AS day, prev::text AS before, prev_currency AS "beforeCurrency",
        amount::text AS after, currency AS "afterCurrency", round((b - a) * 100 / a, 1)::text AS pct, p.tenant_product_id AS "tenantProductId"
      FROM c JOIN store_product p ON p.id = c.store_product_id AND p.tenant_id = ${tenantId}::uuid
      WHERE p.tenant_product_id IS NOT NULL AND c.day >= ${since} AND a > 0 AND abs(b - a) * 100 >= a * ${PRICE_EVENT_MIN_PCT}::int
      ORDER BY c.day`;

    // Solo por producto: la mediana de una categoría mezcla artículos que no se comparan.
    const stats = await tx.marketDailyStat.findMany({
      where: { tenantId, competitorId: null, masterProductId: { not: null }, medianUsd: { not: null }, day: { gte: new Date(now - TREND_DAYS * DAY_MS) } },
      select: { day: true, marketId: true, categoryId: true, masterProductId: true, medianUsd: true },
    });
    const reports = await tx.marketReport.findMany({
      where: live,
      select: { id: true, title: true, marketId: true, periodFrom: true, periodTo: true, createdBy: true, userId: true },
    });

    const used = new Set([...products, ...stats, ...byOffer.values()].map((x) => x.masterProductId).concat(offers.map((o) => o.matches[0]?.masterProductId ?? null)));
    const masters = await tx.masterProduct.findMany({
      where: { id: { in: [...used].filter((x): x is string => x !== null) } },
      select: { id: true, brand: true, model: true, categoryId: true },
    });

    return {
      tenant, markets, categories, masters, products, competitors, channels, recipes,
      offers: offers.map((o) => ({ id: o.id, competitorId: o.competitorId!, categoryId: o.categoryId, masterProductId: o.matches[0]?.masterProductId ?? null })),
      offerPrices: offerChanges.flatMap((c) => (byOffer.has(c.refId) ? [{ ...c, ...byOffer.get(c.refId)! }] : [])),
      storePrices: storeChanges,
      stats: stats.map((s) => ({ ...s, day: fromDay(s.day), medianUsd: Number(s.medianUsd) })),
      reports: reports.map((r) => ({ id: r.id, title: r.title, marketId: r.marketId, from: fromDay(r.periodFrom), to: fromDay(r.periodTo), createdBy: r.createdBy, userId: r.userId })),
    };
  }

  /** Conversaciones y decisiones: solo que las hubo y sobre qué. Su texto es de quien las escribió y no entra. */
  async syncActivity(tenantId: string): Promise<SyncResult> {
    const since = new Date(Date.now() - MEMORY_DAYS * DAY_MS);
    const { sessions, proposals } = await this.db.run(tenantId, async (tx) => ({
      sessions: await tx.assistantSession.findMany({
        where: { tenantId, userId: { not: null }, createdAt: { gte: since }, messages: { some: { role: 'USER' } } },
        select: { id: true, userId: true, scope: true, context: true, createdAt: true },
      }),
      proposals: await tx.actionProposal.findMany({
        where: { tenantId, userId: { not: null }, status: { in: ['CONFIRMED', 'REJECTED'] }, decidedAt: { gte: since } },
        select: { id: true, userId: true, tool: true, status: true, decidedAt: true },
      }),
    }));
    const g = new GraphBuilder();
    for (const s of sessions) {
      const id = g.entity('CONVERSATION', 'AssistantSession', s.id, `Conversación del ${todayIn(DEFAULT_TZ, s.createdAt)}`, { origin: 'ACTIVITY', userId: s.userId, value: { pantalla: s.scope } });
      for (const seen of screenHistory(s.context)) {
        g.edge(id, 'MENTIONS', seen.type === 'competitor' ? idOf('COMPETITOR', seen.id) : idOf('PRODUCT', productKey(seen.id)));
      }
    }
    for (const p of proposals) {
      const approved = p.status === 'CONFIRMED';
      // «propone crear un producto (…)» → «crear un producto». El resumen de la propuesta lleva datos: no entra.
      const what = (toolDef(p.tool)?.summary ?? 'propone una acción del asistente').replace(/^propone /, '').replace(/ \(.*$/, '');
      g.entity('DECISION', 'ActionProposal', p.id, `${approved ? 'Se aprobó' : 'Se rechazó'} ${what}`, {
        origin: 'USER', userId: p.userId, value: { decision: approved ? 'aprobada' : 'rechazada', dia: todayIn(DEFAULT_TZ, p.decidedAt!) },
      });
    }
    return this.sync.apply(tenantId, g, ACTIVITY);
  }
}
