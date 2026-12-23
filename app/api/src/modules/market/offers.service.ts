// Canales anotados a mano, ofertas con su historial, lectura del vendedor
// (auditada), reglas de confianza de la empresa y comparación de un producto.
// Todo cambio de precio pasa por OfferPriceService.
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { conflict, notFound, unprocessable } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { CatalogService, likeWords } from '../catalog/catalog.service.js';
import { DEFAULT_TZ, fromDay, toDay, todayIn } from '../fx/exchange-rate.service.js';
import { changedOfferIds } from '../summary/price-changes.js';
import { comparableOf, measureOf } from '../study/comparable-unit.js';
import { isBaitPrice, isPrivateSeller } from './bait-price.js';
import { evaluateConfidence, marketSettingsFrom, median, type ConfidenceResult, type ConfidenceRules } from './confidence-rules.js';
import { CONTACTS_READ_ACTION } from './competitors.service.js';
import { ContactCipher } from './contact-cipher.js';
import { channelInclude, channelView, day, dec, historyView, matchView, NO_WEB, offerInclude, offerView } from './market-views.js';
import type { CreateChannelSchema, CreateOfferSchema, OffersQuerySchema, UpdateMarketRulesSchema, UpdateOfferSchema } from './market.schemas.js';
import { OfferPriceService, seenAt } from './offer-price.service.js';

const D = Prisma.Decimal;
type Dec = InstanceType<typeof Prisma.Decimal>;
/** Ofertas que entran como mucho en la comparación de un producto. */
const MAX_COMPARED = 500;

/** Instante en que empieza un día en Cuba (04:00 o 05:00 UTC, según la época del año). */
function dayStart(date: string): Date {
  const summer = new Date(`${date}T04:00:00.000Z`);
  return todayIn(DEFAULT_TZ, summer) === date ? summer : new Date(`${date}T05:00:00.000Z`);
}
const nextDay = (date: string) => fromDay(new Date(toDay(date).getTime() + 86_400_000));

/**
 * A mano no se guarda un precio de reclamo. Sin competencia no se sabe que sea una tienda:
 * cuenta como particular, salvo en el canal de una. Quien solicita comprar no usa ese truco.
 */
function assertRealPrice(price: { amount: string; currency: string }, from: { kind: string; channel: { type: string; baseUrl: string }; url?: string | null; seller?: string | null; competitorId?: string | null }) {
  if (from.kind === 'SOLICITUD') return;
  const { type, baseUrl } = from.channel;
  const privateSeller = isPrivateSeller({ channelType: type, channelUrl: baseUrl, url: from.url, seller: from.seller }) || (!from.competitorId && type !== 'COMPETIDOR');
  if (!isBaitPrice(price, privateSeller)) return;
  const message = 'Un particular pone 1 o menos para salir en los filtros: no es un precio. Deja la oferta sin precio o, si es de una tienda, anótala con su competencia';
  throw unprocessable('OFFER_PRICE_BAIT', message, { fieldErrors: { price: [message] } });
}

@Injectable()
export class OffersService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly cipher: ContactCipher,
    private readonly prices: OfferPriceService,
    private readonly catalog: CatalogService,
  ) {}

  // ---------- Reglas de la empresa ----------
  async settings(tx: TenantTx, tenantId: string) {
    const t = await tx.tenant.findFirst({ where: { id: tenantId }, select: { settings: true } });
    return marketSettingsFrom(t?.settings);
  }

  async getRules(ctx: RequestCtx) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, (tx) => this.settings(tx, tenantId));
  }

  async updateRules(ctx: RequestCtx, input: z.infer<typeof UpdateMarketRulesSchema>) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      // Se reescribe el JSON entero: sin bloqueo, dos cambios a la vez perderían uno.
      await tx.$queryRaw`SELECT id FROM tenant WHERE id = ${tenantId}::uuid FOR UPDATE`;
      const t = await tx.tenant.findFirstOrThrow({ where: { id: tenantId }, select: { settings: true } });
      const before = marketSettingsFrom(t.settings);
      const after = { confidence: input.confidence ?? before.confidence, matching: input.matching ?? before.matching };
      const settings = (t.settings && typeof t.settings === 'object' && !Array.isArray(t.settings) ? t.settings : {}) as Record<string, unknown>;
      const market = (settings.market && typeof settings.market === 'object' ? settings.market : {}) as Record<string, unknown>;
      await tx.tenant.update({ where: { id: tenantId }, data: { settings: { ...settings, market: { ...market, ...after } } as Prisma.InputJsonValue } });
      this.db.describe({ entityId: tenantId, before, after });
      return after;
    });
  }

  /** Aplica las reglas de confianza a una oferta ya guardada. Para quien cree ofertas sin pasar por `create`. */
  async applyConfidence(tx: TenantTx, offerId: string, rules: ConfidenceRules): Promise<ConfidenceResult> {
    return (await this.applyConfidenceMany(tx, [offerId], rules)).get(offerId)!;
  }

  /**
   * Lo mismo para muchas (hasta 500 por llamada, como observeMany) con el mismo número de
   * consultas que para una. Devuelve el resultado de cada oferta por su id.
   *
   * Cada precio se compara con los que se ofrecen por lo mismo: igual título, sin mirar
   * mayúsculas, o el mismo producto confirmado, en otras ofertas; las 500 más recientes.
   *
   * `shared`: ofertas cuyo precio es uno solo para varios modelos. Quedan dudosas sea cual
   * sea la regla, y su precio no sirve para juzgar a las demás.
   */
  async applyConfidenceMany(tx: TenantTx, offerIds: readonly string[], rules: ConfidenceRules, shared: ReadonlySet<string> = new Set()): Promise<Map<string, ConfidenceResult>> {
    const ids = [...new Set(offerIds)];
    if (ids.length === 0) return new Map();
    type Target = { id: string; title: string; price: Dec | null; usd: Dec | null; url: string | null; type: string; master: string | null };
    const targets = await tx.$queryRaw<Target[]>`
      SELECT o.id, lower(o.title) AS title, o.current_price AS price, o.current_price_usd AS usd, o.url, c.type::text AS type, m.master_product_id AS master
        FROM offer o JOIN source_channel c ON c.id = o.channel_id
        LEFT JOIN offer_product_match m ON m.offer_id = o.id AND m.status = 'CONFIRMADO'
       WHERE o.id = ANY(${ids}::uuid[])`;
    if (targets.length !== ids.length) throw notFound('Oferta no encontrada');

    // Una más que el tope: después cada oferta se quita a sí misma.
    type Peer = { key: string; id: string; usd: Dec; seen: Date };
    const titles = [...new Set(targets.map((t) => t.title))];
    const masters = [...new Set(targets.flatMap((t) => t.master ?? []))];
    const peers = await tx.$queryRaw<Peer[]>`
      SELECT key, id, usd, seen FROM (
        SELECT key, id, usd, seen, row_number() OVER (PARTITION BY key ORDER BY seen DESC, id) AS n FROM (
          SELECT 't:' || lower(o.title) AS key, o.id, o.current_price_usd AS usd, o.last_seen_at AS seen FROM offer o
           WHERE lower(o.title) = ANY(${titles}::text[])
             AND o.kind = 'OFERTA' AND o.archived_at IS NULL AND o.available AND o.current_price_usd IS NOT NULL
          UNION ALL
          SELECT 'm:' || m.master_product_id, o.id, o.current_price_usd, o.last_seen_at FROM offer_product_match m JOIN offer o ON o.id = m.offer_id
           WHERE m.master_product_id = ANY(${masters}::uuid[]) AND m.status = 'CONFIRMADO'
             AND o.kind = 'OFERTA' AND o.archived_at IS NULL AND o.available AND o.current_price_usd IS NOT NULL
        ) AS found
      ) AS ranked WHERE n <= ${MAX_COMPARED + 1}`;
    const groups = new Map<string, Peer[]>();
    for (const p of peers) {
      const list = groups.get(p.key);
      if (list) list.push(p);
      else groups.set(p.key, [p]);
    }

    const results = new Map<string, ConfidenceResult>();
    for (const t of targets) {
      const same = new Map([...(groups.get(`t:${t.title}`) ?? []), ...(t.master ? (groups.get(`m:${t.master}`) ?? []) : [])].map((p) => [p.id, p]));
      same.delete(t.id);
      for (const id of shared) same.delete(id);
      const nearest = [...same.values()].sort((a, b) => b.seen.getTime() - a.seen.getTime() || (a.id < b.id ? -1 : 1)).slice(0, MAX_COMPARED);
      if (shared.has(t.id)) {
        results.set(t.id, { confidence: 'DUDOSO', rule: 'precio_compartido', median: null });
        continue;
      }
      results.set(t.id, evaluateConfidence({ amountUsd: dec(t.usd), hasPrice: t.price !== null, channelType: t.type, url: t.url, peersUsd: nearest.map((p) => p.usd.toFixed(4)) }, rules));
    }
    for (const confidence of ['CONFIRMADO', 'RUMOR', 'DUDOSO'] as const) {
      const changed = [...results].filter(([, r]) => r.confidence === confidence).map(([id]) => id);
      if (changed.length > 0) await tx.offer.updateMany({ where: { id: { in: changed } }, data: { confidence } });
    }
    return results;
  }

  // ---------- Canales ----------
  async createChannel(ctx: RequestCtx, input: z.infer<typeof CreateChannelSchema>) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      await this.assertCompetitor(tx, input.competitorId);
      const baseUrl = input.baseUrl ?? `${NO_WEB}${randomUUID()}`;
      const dup = await tx.sourceChannel.findFirst({ where: { baseUrl, scopeKey: '' }, select: { id: true } });
      if (dup) throw conflict('CHANNEL_EXISTS', 'Ya hay un canal con esa dirección');
      const c = await tx.sourceChannel.create({ data: { tenantId, name: input.name, baseUrl, type: input.type, status: 'ACTIVO', competitorId: input.competitorId ?? null }, include: channelInclude });
      const view = channelView(c);
      this.db.describe({ entityId: c.id, before: null, after: view });
      return view;
    });
  }

  // ---------- Ofertas ----------
  async list(ctx: RequestCtx, q: z.infer<typeof OffersQuerySchema>) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const category: Prisma.CategoryWhereInput | null =
        q.market || q.category ? { ...(q.market ? { market: { key: q.market } } : {}), ...(q.category ? await this.catalog.categorySubtree(tx, q.category) : {}) } : null;
      const where: Prisma.OfferWhereInput = {
        archivedAt: q.archived ? { not: null } : null,
        ...(q.changedDays ? { id: { in: await changedOfferIds(tx, todayIn(DEFAULT_TZ, new Date(Date.now() - q.changedDays * 86_400_000))) } } : {}),
        ...(q.channel ? { channelId: q.channel } : {}),
        ...(q.competitor ? { competitorId: q.competitor } : {}),
        ...(q.confidence ? { confidence: q.confidence } : {}),
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.available !== undefined ? { available: q.available } : {}),
        ...(q.from || q.to ? { lastSeenAt: { ...(q.from ? { gte: dayStart(q.from) } : {}), ...(q.to ? { lt: dayStart(nextDay(q.to)) } : {}) } } : {}),
        ...(category ? { OR: [{ category }, { matches: { some: { status: 'CONFIRMADO', masterProduct: { category } } } }] } : {}),
        AND: likeWords(q.q).map((like) => {
          const contains = { contains: like.slice(1, -1), mode: 'insensitive' as const };
          return { OR: [{ title: contains }, { brand: contains }, { sku: contains }, { competitor: { name: contains } }] };
        }),
      };
      const items = await tx.offer.findMany({ where, include: offerInclude, orderBy: [{ lastSeenAt: 'desc' }, { title: 'asc' }, { id: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize });
      const total = await tx.offer.count({ where });
      return { items: items.map(offerView), total, page: q.page, pageSize: q.pageSize };
    });
  }

  private async find(tx: TenantTx, id: string, archived = false) {
    assertUuid(id);
    const o = await tx.offer.findFirst({ where: { id, ...(archived ? {} : { archivedAt: null }) }, include: offerInclude });
    if (!o) throw notFound('Oferta no encontrada');
    return o;
  }

  private async detail(tx: TenantTx, id: string) {
    const offer = offerView(await this.find(tx, id, true));
    const history = await tx.offerPriceHistory.findMany({ where: { offerId: id }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
    const matches = await tx.offerProductMatch.findMany({ where: { offerId: id }, include: { masterProduct: { select: { brand: true, model: true } } }, orderBy: { confidence: 'desc' } });
    return { offer, view: { ...offer, history: history.map(historyView), matches: matches.map(matchView) } };
  }

  /** Ficha, también archivada, con su historial. */
  async get(ctx: RequestCtx, id: string) {
    return this.db.run(tenantOf(ctx), async (tx) => (await this.detail(tx, id)).view);
  }

  // Las claves ajenas no miran la empresa: se comprueba aquí, con RLS.
  private async assertCompetitor(tx: TenantTx, id: string | null | undefined) {
    if (!id || (await tx.competitor.findFirst({ where: { id, archivedAt: null }, select: { id: true } }))) return;
    throw unprocessable('COMPETITOR_INVALID', 'La competencia no existe', { fieldErrors: { competitorId: ['La competencia no existe'] } });
  }

  async create(ctx: RequestCtx, input: z.infer<typeof CreateOfferSchema>) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      const channel = await tx.sourceChannel.findFirst({ where: { id: input.channelId, archivedAt: null }, select: { id: true, type: true, baseUrl: true } });
      if (!channel) throw unprocessable('CHANNEL_INVALID', 'El canal no existe', { fieldErrors: { channelId: ['El canal no existe'] } });
      await this.assertCompetitor(tx, input.competitorId);
      if (input.categoryId && !(await tx.category.findFirst({ where: { id: input.categoryId, archivedAt: null }, select: { id: true } }))) {
        throw unprocessable('CATEGORY_INVALID', 'La categoría no existe', { fieldErrors: { categoryId: ['La categoría no existe'] } });
      }
      if (input.price) assertRealPrice({ amount: input.price, currency: input.currency! }, { kind: input.kind, channel, url: input.url, seller: input.sellerName, competitorId: input.competitorId });
      const externalId = input.externalId ? this.cipher.publicId(input.externalId) : `manual:${randomUUID()}`;
      if (await tx.offer.findFirst({ where: { channelId: channel.id, externalId }, select: { id: true } })) throw conflict('OFFER_EXISTS', 'Ya hay una oferta con ese identificador en el canal');
      const date = input.date ?? todayIn(DEFAULT_TZ);
      const seen = seenAt(date);
      const offer = await tx.offer.create({
        data: {
          tenantId, channelId: channel.id, competitorId: input.competitorId ?? null, categoryId: input.categoryId ?? null, externalId,
          title: input.title, kind: input.kind, itemType: input.itemType, brand: input.brand ?? null, sku: input.sku ?? null,
          // El nombre va siempre cifrado, también el de quien atiende una tienda: la columna en claro no se usa.
          sellerNameEnc: this.cipherOrNull(input.sellerName),
          sellerPhoneEnc: this.cipherOrNull(input.sellerPhone),
          phoneHash: input.sellerPhone ? this.cipher.phoneHash(input.sellerPhone) : null,
          province: input.province ?? null, note: input.note ?? null, condition: input.condition ?? null, url: input.url ?? null,
          firstSeenAt: seen, lastSeenAt: seen,
        },
        select: { id: true },
      });
      if (input.price) await this.prices.observe(tx, offer, { amount: input.price, currency: input.currency!, date });
      if (input.confidence) await tx.offer.update({ where: { id: offer.id }, data: { confidence: input.confidence } });
      else await this.applyConfidence(tx, offer.id, (await this.settings(tx, tenantId)).confidence);
      const after = await this.detail(tx, offer.id);
      this.db.describe({ entityId: offer.id, before: null, after: after.offer });
      return after.view;
    });
  }

  /** Sin dato no hace falta la clave: una oferta sin vendedor se guarda aunque no esté configurada. */
  private cipherOrNull(plain: string | null | undefined) {
    return plain ? this.cipher.encrypt(plain) : null;
  }

  async update(ctx: RequestCtx, id: string, input: z.infer<typeof UpdateOfferSchema>) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      // Antes de leer: la moneda por defecto y el «antes» de la auditoría son los que
      // haya al tocar el turno, no los que hubiera al llegar la petición.
      await tx.$queryRaw`SELECT id FROM offer WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.find(tx, id, input.archived === false);
      let priceUpdate: { late: boolean; currentChanged: boolean } | null = null;
      if (input.price !== undefined) {
        const currency = input.currency ?? before.currency?.trim();
        if (!currency) throw unprocessable('VALIDATION_ERROR', 'Datos no válidos', { formErrors: [], fieldErrors: { currency: ['Indica la moneda del precio'] } });
        const channel = await tx.sourceChannel.findUniqueOrThrow({ where: { id: before.channelId }, select: { type: true, baseUrl: true } });
        assertRealPrice({ amount: input.price, currency }, { kind: before.kind, channel, url: before.url, competitorId: before.competitorId });
        const r = await this.prices.observe(tx, before, { amount: input.price, currency, date: input.date ?? todayIn(DEFAULT_TZ), correction: true });
        priceUpdate = { late: r.late, currentChanged: r.changed };
      }
      await tx.offer.update({
        where: { id: before.id },
        data: {
          ...(input.confidence ? { confidence: input.confidence } : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
          ...(input.available !== undefined ? { available: input.available } : {}),
          ...(input.archived === false ? { archivedAt: null } : {}),
        },
      });
      const after = await this.detail(tx, id);
      this.db.describe({ entityId: id, before: offerView(before), after: after.offer });
      return { ...after.view, priceUpdate };
    });
  }

  /** Sale de listas, medianas y avisos. Conserva su historial de precios y se recupera con `archived: false`. */
  async archive(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      await tx.$queryRaw`SELECT id FROM offer WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.find(tx, id);
      const after = await tx.offer.update({ where: { id: before.id }, data: { archivedAt: new Date() }, include: offerInclude });
      this.db.describe({ entityId: id, before: offerView(before), after: offerView(after) });
      return { ok: true as const };
    });
  }

  /** Nombre y teléfono del vendedor descifrados; deja un AuditEvent contactos.leer. */
  async readSeller(ctx: RequestCtx, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      const o = await this.find(tx, id);
      this.cipher.assertConfigured();
      const phone = this.cipher.decrypt(o.sellerPhoneEnc);
      const sellerName = o.sellerName ?? this.cipher.decrypt(o.sellerNameEnc);
      await this.audit.record(
        { tenantId, actorType: 'PERSON', actorId: ctx.userId, userId: ctx.userId, action: CONTACTS_READ_ACTION, entityType: 'offer', entityId: o.id, after: { nombre: sellerName !== null, telefono: phone !== null }, ip: ctx.ip },
        tx,
      );
      return { offerId: o.id, sellerName, phone };
    });
  }

  // ---------- Comparación de un producto ----------
  /**
   * Precios ofrecidos por un producto maestro. Solo entran las ofertas cuyo
   * emparejamiento con él está confirmado, y se comparan además con la medida de su
   * mercado (USD/W, USD/página…). Cada vendedor cuenta una vez, con su último precio.
   * Las dudosas se enseñan, pero no entran en las cifras. Las antiguas sí entran.
   */
  async productMarket(ctx: RequestCtx, masterId: string) {
    assertUuid(masterId);
    return this.db.run(tenantOf(ctx), async (tx) => {
      const master = await tx.masterProduct.findFirst({ where: { id: masterId }, include: { category: { include: { market: true } } } });
      if (!master) throw notFound('Producto maestro no encontrado');
      const found = await tx.offer.findMany({
        where: { archivedAt: null, kind: 'OFERTA', matches: { some: { masterProductId: masterId, status: 'CONFIRMADO' } } },
        select: {
          id: true, title: true, condition: true, confidence: true, available: true, currentPrice: true, currentPriceUsd: true, lastSeenAt: true, phoneHash: true,
          channel: { select: { name: true } }, competitor: { select: { id: true, name: true } },
        },
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
        take: MAX_COMPARED + 1,
      });
      const offers = found.slice(0, MAX_COMPARED);
      const history = await tx.offerPriceHistory.findMany({
        where: { offerId: { in: offers.map((o) => o.id) }, amountUsd: { not: null } },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        select: { offerId: true, date: true, amountUsd: true },
      });
      // La misma medida que el estudio: una batería, por kWh aunque su mercado vaya por W (RULE-025).
      const { qty } = measureOf(master, master.category, master.category.market.comparableUnit);
      const unit = (usd: Dec | string | null) => (usd === null || !qty ? null : new D(usd).div(qty).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(6));

      // Un punto por día y oferta: el último de ese día.
      const series = new Map<string, Map<string, string>>(offers.map((o) => [o.id, new Map()]));
      for (const h of history) series.get(h.offerId)!.set(day(h.date), h.amountUsd!.toFixed(4));

      // Sin competencia, dos ofertas con el mismo teléfono son del mismo vendedor. El
      // hash solo agrupa: no sale en la respuesta.
      const groups = new Map<string, typeof offers>();
      for (const o of offers) {
        const key = o.competitor?.id ?? (o.phoneHash ? `tel:${o.phoneHash}` : o.id);
        groups.set(key, [...(groups.get(key) ?? []), o]);
      }
      const seenOn = (o: (typeof offers)[number]) => todayIn(DEFAULT_TZ, o.lastSeenAt);
      const excluded = (o: (typeof offers)[number]) => {
        if (!o.available) return 'AGOTADA' as const;
        if (o.currentPrice === null) return 'SIN_PRECIO' as const;
        if (o.currentPriceUsd === null) return 'SIN_USD' as const;
        return o.confidence === 'DUDOSO' ? ('DUDOSA' as const) : null;
      };
      const counted = offers.filter((o) => excluded(o) === null);
      const excludedBy = (reason: ReturnType<typeof excluded>) => offers.filter((o) => excluded(o) === reason).length;
      const requests = await tx.offer.count({ where: { archivedAt: null, kind: 'SOLICITUD', matches: { some: { masterProductId: masterId, status: 'CONFIRMADO' } } } });
      const sellers = [...groups.values()].map((list) => {
        // La vista más reciente; si hay varias el mismo día, la más barata.
        const last = list
          .filter((o) => counted.includes(o))
          .sort((a, b) => seenOn(b).localeCompare(seenOn(a)) || a.currentPriceUsd!.comparedTo(b.currentPriceUsd!))
          .at(0);
        const { competitor } = list[0];
        return {
          key: competitor?.id ?? `oferta:${list[0].id}`,
          competitorId: competitor?.id ?? null,
          name: competitor?.name ?? null,
          last: dec(last?.currentPriceUsd),
          lastUnit: unit(last?.currentPriceUsd ?? null),
          lastDate: last ? seenOn(last) : null,
          offers: list.map((o) => ({
            id: o.id, title: o.title, channel: o.channel.name, condition: o.condition, confidence: o.confidence, available: o.available,
            priceUsd: dec(o.currentPriceUsd), unitUsd: unit(o.currentPriceUsd), lastSeenAt: o.lastSeenAt.toISOString(),
            lastSeenOn: seenOn(o), excluded: excluded(o),
            series: [...series.get(o.id)!].map(([date, amountUsd]) => ({ date, amountUsd, unitUsd: unit(amountUsd) })),
          })),
        };
      });

      const priced = sellers.filter((s) => s.last !== null);
      const lasts = priced.map((s) => s.last!);
      const dates = priced.map((s) => s.lastDate!).sort();
      const amounts = lasts.map((v) => new D(v));
      const min = amounts.length ? D.min(...amounts).toFixed(4) : null;
      const max = amounts.length ? D.max(...amounts).toFixed(4) : null;
      const mid = median(lasts);
      const newest = [...priced].sort((a, b) => b.lastDate!.localeCompare(a.lastDate!) || new D(a.last!).comparedTo(b.last!)).at(0);
      return {
        basis: 'OFERTADO' as const,
        product: { id: master.id, brand: master.brand, model: master.model, market: master.category.market.key, ...comparableOf(master) },
        current: {
          offers: counted.length,
          sellers: priced.length,
          excluded: { requests, unavailable: excludedBy('AGOTADA'), withoutPrice: excludedBy('SIN_PRECIO'), withoutUsd: excludedBy('SIN_USD'), dubious: excludedBy('DUDOSA') },
          from: dates[0] ?? null,
          to: dates.at(-1) ?? null,
          last: newest?.last ?? null,
          min, median: mid, max,
          minUnit: unit(min), medianUnit: unit(mid), maxUnit: unit(max),
        },
        sellers: sellers.sort((a, b) => (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) || (a.name ?? '').localeCompare(b.name ?? '') || a.key.localeCompare(b.key)),
        truncated: found.length > MAX_COMPARED,
      };
    });
  }
}
