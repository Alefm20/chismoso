// Emparejar cada oferta con nuestro producto maestro equivalente. El sistema guarda
// sugerencias (offer_product_match PENDIENTE) y decide siempre una persona: nada se
// confirma solo, tampoco un modelo exacto.
// - Una oferta tiene como mucho un producto confirmado. Con otro ya puesto, cambiarlo
//   hay que pedirlo (`replace`).
// - Lo rechazado no se vuelve a proponer, pero una persona puede elegirlo a mano.
// - Dos decisiones a la vez sobre una oferta van en fila (se bloquea la oferta): vale la
//   primera y la segunda recibe 409.
// - Mercado, condición y medida se comprueban otra vez al decidir (RULE-025).
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { AppError, conflict, notFound, unprocessable } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { likeWords } from '../catalog/catalog.service.js';
import { matchView, offerInclude, offerView } from './market-views.js';
import { comparableOf } from '../study/comparable-unit.js';
import type { ManualMatchSchema, MatchQueueQuerySchema } from './market.schemas.js';
import { createMasterMatcher, equivalenceIssues, type MasterForMatch, type MasterMatcher, type OfferForMatch } from './match-suggester.js';

/** Ofertas por llamada a suggestFor: cabe con holgura en los 5 s de una transacción. */
export const SUGGEST_MAX = 500;
const CONFIRM_BATCH = 200;

const masterInclude = { category: { select: { path: true, market: { select: { key: true, comparableUnit: true } } } } } satisfies Prisma.MasterProductInclude;
const matchInclude = { masterProduct: { include: masterInclude } } satisfies Prisma.OfferProductMatchInclude;
const offerFields = { title: true, brand: true, sku: true, condition: true, category: { select: { market: { select: { key: true } } } } } satisfies Prisma.OfferSelect;

type OfferFields = Prisma.OfferGetPayload<{ select: typeof offerFields }>;
const forMatch = (o: OfferFields): OfferForMatch => ({ title: o.title, brand: o.brand, sku: o.sku, condition: o.condition, market: o.category?.market.key ?? null });
type MasterFields = Pick<MasterForMatch, 'id' | 'brand' | 'model' | 'aliases' | 'attributes'> & { category: { market: { key: string } } };
const masterForMatch = (m: MasterFields): MasterForMatch => ({ id: m.id, brand: m.brand, model: m.model, aliases: m.aliases, attributes: m.attributes, market: m.category.market.key });

/**
 * Tras una carga grande y hasta el siguiente ANALYZE, Postgres cree que ofertas y sugerencias
 * están casi vacías y las une fila a fila: con 5.000 × 5.000, varios segundos por consulta. Para
 * lo que recorre muchas ofertas, dentro de `fn` no se le deja.
 */
async function withoutNestedLoops<T>(tx: TenantTx, fn: () => Promise<T>): Promise<T> {
  await tx.$executeRaw`SET LOCAL enable_nestloop = off`;
  const result = await fn();
  await tx.$executeRaw`SET LOCAL enable_nestloop = on`;
  return result;
}

@Injectable()
export class MatchesService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  // ---------- Sugerir ----------
  /** Buscador sobre el catálogo de ahora. Para varios lotes seguidos se carga una vez. */
  async loadMatcher(tx: TenantTx): Promise<MasterMatcher> {
    const masters = await tx.masterProduct.findMany({
      where: { archivedAt: null },
      select: { id: true, brand: true, model: true, aliases: true, attributes: true, category: { select: { market: { select: { key: true } } } } },
    });
    return createMasterMatcher(masters.map(masterForMatch));
  }

  /**
   * Deja al día las sugerencias de esas ofertas (hasta SUGGEST_MAX): añade las nuevas y
   * quita las que ya no valen. No toca las que tienen producto ni repite lo rechazado.
   * Para quien cree ofertas sin pasar por las rutas; audita quien llama.
   */
  async suggestFor(tx: TenantTx, tenantId: string, offerIds: readonly string[], matcher?: MasterMatcher): Promise<{ created: number; removed: number }> {
    if (offerIds.length === 0) return { created: 0, removed: 0 };
    if (offerIds.length > SUGGEST_MAX) throw new Error(`suggestFor admite hasta ${SUGGEST_MAX} ofertas por llamada`);
    const match = matcher ?? (await this.loadMatcher(tx));
    const offers = await withoutNestedLoops(tx, () =>
      tx.offer.findMany({
        where: { id: { in: [...offerIds] }, archivedAt: null, itemType: 'PRODUCTO', matches: { none: { status: 'CONFIRMADO' } } },
        select: { id: true, ...offerFields, matches: { select: { id: true, masterProductId: true, status: true, confidence: true } } },
      }),
    );
    const created: Prisma.OfferProductMatchCreateManyInput[] = [];
    const removed: string[] = [];
    const changed = new Map<string, { ids: string[]; data: { confidence: number; method: 'EXACTO' | 'ATRIBUTOS' } }>();
    for (const o of offers) {
      const rejected = new Set(o.matches.filter((m) => m.status === 'RECHAZADO').map((m) => m.masterProductId));
      const pending = new Map(o.matches.filter((m) => m.status === 'PENDIENTE').map((m) => [m.masterProductId, m]));
      for (const { masterProductId, method, confidence } of match(forMatch(o), rejected)) {
        const known = pending.get(masterProductId);
        pending.delete(masterProductId);
        if (!known) created.push({ tenantId, offerId: o.id, masterProductId, method, confidence, status: 'PENDIENTE' });
        else if (!known.confidence.equals(confidence)) {
          const key = `${method} ${confidence}`;
          changed.set(key, { ids: [...(changed.get(key)?.ids ?? []), known.id], data: { confidence, method } });
        }
      }
      removed.push(...[...pending.values()].map((m) => m.id));
    }
    // Siempre con el estado: entre leer y escribir puede haber decidido una persona.
    const gone = removed.length > 0 ? (await tx.offerProductMatch.deleteMany({ where: { id: { in: removed }, status: 'PENDIENTE' } })).count : 0;
    for (const { ids, data } of changed.values()) await tx.offerProductMatch.updateMany({ where: { id: { in: ids }, status: 'PENDIENTE' }, data });
    const added = created.length > 0 ? (await tx.offerProductMatch.createMany({ data: created, skipDuplicates: true })).count : 0;
    return { created: added, removed: gone };
  }

  /** Sugerencias de una oferta recién anotada a mano, en la transacción de su alta. */
  async suggestForNew(ctx: RequestCtx, offerId: string) {
    const tenantId = tenantOf(ctx);
    await this.db.run(tenantId, (tx) => this.suggestFor(tx, tenantId, [offerId]));
  }

  /**
   * Vuelve a buscar para todas las ofertas sin producto: hace falta al añadir o cambiar
   * productos. Va por lotes, cada uno con su transacción y su auditoría; repetirlo no
   * duplica, así que si se corta basta con pedirlo otra vez.
   */
  async suggestAll(ctx: RequestCtx) {
    const tenantId = tenantOf(ctx);
    const matcher = await this.db.run(tenantId, (tx) => this.loadMatcher(tx));
    const total = { offers: 0, created: 0, removed: 0 };
    for (let after: string | undefined; ; ) {
      const ids = await this.db.run(tenantId, async (tx) => {
        const batch = await withoutNestedLoops(tx, () =>
          tx.offer.findMany({
            where: { archivedAt: null, itemType: 'PRODUCTO', matches: { none: { status: 'CONFIRMADO' } }, ...(after ? { id: { gt: after } } : {}) },
            select: { id: true },
            orderBy: { id: 'asc' },
            take: SUGGEST_MAX,
          }),
        );
        const done = await this.suggestFor(tx, tenantId, batch.map((o) => o.id), matcher);
        if (done.created + done.removed > 0) {
          await this.audit.record({ tenantId, actorType: 'PERSON', actorId: ctx.userId, action: 'ofertas.emparejar.sugerir', entityType: 'offer_product_match', entityId: tenantId, after: { ofertas: batch.length, nuevas: done.created, quitadas: done.removed } }, tx);
        }
        total.offers += batch.length;
        total.created += done.created;
        total.removed += done.removed;
        return batch.map((o) => o.id);
      });
      if (ids.length < SUGGEST_MAX) return total;
      after = ids.at(-1);
    }
  }

  /**
   * Confirma de una vez las sugerencias de marca y modelo exactos y sin ningún aviso, en las
   * ofertas de esos canales. Solo para la carga por orden, con el permiso que la persona ya
   * dio: `note` lo dice en la auditoría de cada una. No toca lo confirmado ni lo rechazado,
   * y con dos modelos exactos no elige.
   */
  async confirmExact(ctx: RequestCtx, channelUrls: string[], note: string): Promise<number> {
    const tenantId = tenantOf(ctx);
    const matcher = await this.db.run(tenantId, (tx) => this.loadMatcher(tx));
    let total = 0;
    for (let after: string | undefined; ; ) {
      const last = await this.db.run(tenantId, async (tx) => {
        const batch = await tx.offer.findMany({
          where: { archivedAt: null, itemType: 'PRODUCTO', channel: { baseUrl: { in: channelUrls } }, matches: { some: { status: 'PENDIENTE' }, none: { status: 'CONFIRMADO' } }, ...(after ? { id: { gt: after } } : {}) },
          select: { id: true }, orderBy: { id: 'asc' }, take: CONFIRM_BATCH,
        });
        const ids = batch.map((o) => o.id);
        await tx.$queryRaw`SELECT id FROM offer WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
        // Con las ofertas bloqueadas: lo que alguien decidiera entretanto ya se ve.
        const offers = await tx.offer.findMany({ where: { id: { in: ids }, archivedAt: null, matches: { none: { status: 'CONFIRMADO' } } }, select: { id: true, ...offerFields, matches: true } });
        const chosen = offers.flatMap((o) => {
          const rejected = new Set(o.matches.filter((m) => m.status === 'RECHAZADO').map((m) => m.masterProductId));
          const exact = matcher(forMatch(o), rejected).filter((s) => s.method === 'EXACTO');
          const match = exact.length === 1 && exact[0].warnings.length === 0 ? o.matches.find((m) => m.masterProductId === exact[0].masterProductId && m.status === 'PENDIENTE') : undefined;
          return match ? [match] : [];
        });
        if (chosen.length > 0) {
          await tx.offerProductMatch.updateMany({ where: { id: { in: chosen.map((m) => m.id) }, status: 'PENDIENTE' }, data: { status: 'CONFIRMADO', decidedBy: ctx.userId, decidedAt: new Date() } });
          await this.audit.recordMany(
            chosen.map((m) => ({
              tenantId, actorType: 'PERSON', actorId: ctx.userId, userId: ctx.userId, action: 'ofertas.emparejar.confirmar', entityType: 'offer_product_match', entityId: m.id,
              before: { status: 'PENDIENTE' }, after: { status: 'CONFIRMADO', offerId: m.offerId, masterProductId: m.masterProductId, method: 'EXACTO', nota: note },
            })),
            tx,
          );
        }
        total += chosen.length;
        return ids.length < CONFIRM_BATCH ? null : ids.at(-1)!;
      });
      if (last === null) return total;
      after = last;
    }
  }

  // ---------- Cola ----------
  /** Ofertas sin producto, primero las de sugerencia más segura. */
  async queue(ctx: RequestCtx, q: z.infer<typeof MatchQueueQuerySchema>) {
    const market = Prisma.sql`EXISTS (SELECT 1 FROM category c JOIN market k ON k.id = c.market_id WHERE c.id = o.category_id AND k.key = ${q.market ?? ''})`;
    const from = Prisma.sql`
      FROM offer o
      LEFT JOIN (
        SELECT m.offer_id, max(m.confidence) AS best, array_agg(k.key) AS markets
          FROM offer_product_match m JOIN master_product p ON p.id = m.master_product_id AND p.archived_at IS NULL
          JOIN category c ON c.id = p.category_id JOIN market k ON k.id = c.market_id
         WHERE m.status = 'PENDIENTE' GROUP BY m.offer_id
      ) s ON s.offer_id = o.id
     WHERE o.archived_at IS NULL AND o.item_type = 'PRODUCTO'
       AND NOT EXISTS (SELECT 1 FROM offer_product_match d WHERE d.offer_id = o.id AND d.status = 'CONFIRMADO')
       AND ${q.suggested ? Prisma.sql`s.offer_id IS NOT NULL` : Prisma.sql`s.offer_id IS NULL`}
       ${q.offer ? Prisma.sql`AND o.id = ${q.offer}::uuid` : Prisma.empty}
       ${q.channel ? Prisma.sql`AND o.channel_id = ${q.channel}::uuid` : Prisma.empty}
       ${q.competitor ? Prisma.sql`AND o.competitor_id = ${q.competitor}::uuid` : Prisma.empty}
       ${q.market ? Prisma.sql`AND (${market} OR ${q.market} = ANY(s.markets))` : Prisma.empty}
       ${Prisma.join(likeWords(q.q).map((like) => Prisma.sql`AND lower(concat_ws(' ', o.title, o.brand, o.sku)) LIKE ${like}`).concat(Prisma.empty), ' ')}`;
    const { ids, total, offers, pending } = await this.db.run(tenantOf(ctx), async (tx) => {
      const [page] = await withoutNestedLoops(tx, () => tx.$queryRaw<{ ids: string[]; total: bigint }[]>`
        WITH found AS MATERIALIZED (SELECT o.id, o.last_seen_at, s.best ${from})
        SELECT ARRAY(SELECT id::text FROM found ORDER BY best DESC NULLS LAST, last_seen_at DESC, id LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}) AS ids,
               (SELECT count(*) FROM found) AS total`);
      const { ids } = page;
      const offers = await tx.offer.findMany({ where: { id: { in: ids } }, include: { ...offerInclude, category: offerFields.category } });
      const pending = await tx.offerProductMatch.findMany({
        where: { offerId: { in: ids }, status: 'PENDIENTE', masterProduct: { archivedAt: null } },
        include: matchInclude,
        orderBy: [{ confidence: 'desc' }, { id: 'asc' }],
      });
      return { ...page, offers, pending };
    });
    // Fuera de la transacción: solo cálculo.
    const byId = new Map(offers.map((o) => [o.id, o]));
    const items = ids.map((id) => {
      const o = byId.get(id)!;
      const suggestions = pending.filter((m) => m.offerId === id).map((m) => {
        // El porqué se calcula con los datos de ahora, no con los de cuando se sugirió.
        const master = masterForMatch(m.masterProduct);
        const why = createMasterMatcher([master])(forMatch(o)).at(0);
        const { category } = m.masterProduct;
        return {
          id: m.id, masterProductId: m.masterProductId, brand: master.brand, model: master.model, market: master.market, categoryPath: category.path,
          ...comparableOf(m.masterProduct), confidence: m.confidence.toFixed(4), method: m.method,
          reasons: why?.reasons ?? [], warnings: why?.warnings ?? ['El producto o la oferta han cambiado desde que se sugirió'], blocked: equivalenceIssues(forMatch(o), master),
        };
      });
      return { offer: offerView(o), suggestions };
    });
    return { items, total: Number(total), page: q.page, pageSize: q.pageSize };
  }

  // ---------- Decidir ----------
  private view(m: Prisma.OfferProductMatchGetPayload<{ include: typeof matchInclude }>) {
    return { ...matchView(m), offerId: m.offerId };
  }

  /** Bloquea la oferta hasta el final y devuelve lo que hay para decidir. */
  private async lockOffer(tx: TenantTx, offerId: string) {
    await tx.$queryRaw`SELECT id FROM offer WHERE id = ${offerId}::uuid FOR UPDATE`;
    const offer = await tx.offer.findFirst({ where: { id: offerId, archivedAt: null }, select: offerFields });
    if (!offer) throw notFound('Oferta no encontrada');
    const confirmed = await tx.offerProductMatch.findFirst({ where: { offerId, status: 'CONFIRMADO' }, include: matchInclude });
    return { offer: forMatch(offer), confirmed };
  }

  /** La sugerencia, con su oferta bloqueada; 409 si ya la resolvió alguien. */
  private async pending(tx: TenantTx, id: string) {
    assertUuid(id);
    const found = await tx.offerProductMatch.findFirst({ where: { id }, select: { offerId: true } });
    if (!found) throw notFound('Sugerencia no encontrada');
    const { offer, confirmed } = await this.lockOffer(tx, found.offerId);
    const m = await tx.offerProductMatch.findFirst({ where: { id }, include: matchInclude });
    if (m?.status !== 'PENDIENTE') throw conflict('MATCH_NOT_PENDING', 'Esta sugerencia ya se resolvió: actualiza la cola');
    return { m, offer, confirmed };
  }

  private static assertEquivalent(offer: OfferForMatch, master: MasterFields) {
    const issues = equivalenceIssues(offer, masterForMatch(master));
    if (issues.length > 0) throw new AppError(422, 'MATCH_NOT_EQUIVALENT', `No son equivalentes. ${issues.join('. ')}`, { issues });
  }

  private static alreadyMatched(m: { masterProductId: string; masterProduct: { brand: string; model: string } }) {
    return new AppError(409, 'MATCH_EXISTS', `La oferta ya está emparejada con ${m.masterProduct.brand} ${m.masterProduct.model}`, { masterProductId: m.masterProductId });
  }

  private async resolve(tx: TenantTx, ctx: RequestCtx, m: Prisma.OfferProductMatchGetPayload<{ include: typeof matchInclude }>, status: 'CONFIRMADO' | 'RECHAZADO') {
    const { count } = await tx.offerProductMatch.updateMany({ where: { id: m.id, status: 'PENDIENTE' }, data: { status, decidedBy: ctx.userId, decidedAt: new Date() } });
    if (count === 0) throw conflict('MATCH_NOT_PENDING', 'Esta sugerencia ya se resolvió: actualiza la cola');
    const view = this.view({ ...m, status });
    this.db.describe({ entityId: m.id, before: this.view(m), after: view });
    return view;
  }

  async confirm(ctx: RequestCtx, id: string) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const { m, offer, confirmed } = await this.pending(tx, id);
      if (confirmed) throw MatchesService.alreadyMatched(confirmed);
      if (m.masterProduct.archivedAt) throw unprocessable('MASTER_INVALID', 'El producto está archivado');
      MatchesService.assertEquivalent(offer, m.masterProduct);
      return this.resolve(tx, ctx, m, 'CONFIRMADO');
    });
  }

  async reject(ctx: RequestCtx, id: string) {
    return this.db.run(tenantOf(ctx), async (tx) => this.resolve(tx, ctx, (await this.pending(tx, id)).m, 'RECHAZADO'));
  }

  /** Producto elegido por una persona, esté o no entre las sugerencias. */
  async manual(ctx: RequestCtx, offerId: string, input: z.infer<typeof ManualMatchSchema>) {
    assertUuid(offerId);
    const tenantId = tenantOf(ctx);
    const { masterProductId } = input;
    return this.db.run(tenantId, async (tx) => {
      const { offer, confirmed } = await this.lockOffer(tx, offerId);
      const master = await tx.masterProduct.findFirst({ where: { id: masterProductId, archivedAt: null }, include: masterInclude });
      if (!master) throw unprocessable('MASTER_INVALID', 'El producto maestro no existe', { fieldErrors: { masterProductId: ['El producto maestro no existe'] } });
      if (confirmed?.masterProductId === masterProductId) {
        this.db.describe({ skip: true });
        return this.view(confirmed);
      }
      if (confirmed && !input.replace) throw MatchesService.alreadyMatched(confirmed);
      MatchesService.assertEquivalent(offer, master);
      const decided = { decidedBy: ctx.userId, decidedAt: new Date() };
      // Antes que el nuevo: la base solo admite un confirmado por oferta.
      if (confirmed) await tx.offerProductMatch.update({ where: { id: confirmed.id }, data: { status: 'RECHAZADO', ...decided } });
      const chosen = { method: 'MANUAL', confidence: 1, status: 'CONFIRMADO', ...decided } as const;
      const row = await tx.offerProductMatch.upsert({
        where: { offerId_masterProductId: { offerId, masterProductId } },
        create: { tenantId, offerId, masterProductId, ...chosen },
        update: chosen,
        include: matchInclude,
      });
      const view = this.view(row);
      this.db.describe({ entityId: row.id, before: confirmed ? this.view(confirmed) : null, after: view });
      return view;
    });
  }
}
