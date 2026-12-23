// Guarda lo leído: oferta, precio y, solo de lo nuevo, lo que cambió o lo que dio
// problemas, el bruto. Por lotes cortos, cada uno en su transacción, que se pueden
// repetir sin duplicar. El precio lo escribe siempre OfferPriceService.
//
// Los textos vienen de una web ajena: son datos. Antes de guardarlos se quitan los
// teléfonos (DEC-133) y los caracteres de control, y el nombre del vendedor va cifrado.
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { isBaitPrice, isPrivateSeller } from '../market/bait-price.js';
import { ContactCipher } from '../market/contact-cipher.js';
import { checkObservation, OfferPriceService, seenAt, type Observation } from '../market/offer-price.service.js';
import { OffersService } from '../market/offers.service.js';
import { maskPhones } from '../market/phone-mask.js';
import { ABSENT_DAYS_LIMIT } from './channel-health.js';
import { readsDetailPages } from './recipe/recipe.schema.js';
import type { Recipe } from './recipe/recipe.types.js';
import { identityUrl } from './recipe/site-url.js';
import { siteLink, withRetry } from './run-errors.js';
import type { ReadItem, RecipeReading } from './run-result.schema.js';
import { type ActiveRun, lockRun } from './run-state.js';

/** Productos por transacción: se cortan a los cinco segundos. */
const BATCH = 50;
const MAX_SEEN_URLS = 50;
const CONDITION = { NEW: 'Nuevo', USED: 'Usado', REFURBISHED: 'Reacondicionado' } as const;

type Prepared = {
  /** Null: lleva un teléfono y faltan las claves para guardarlo cifrado. */
  externalId: string | null;
  /** Dirección propia, para reconocerlo aunque cambie de identificador. */
  identity: string | null;
  identifiedBy: 'sku' | 'url';
  url: string | null;
  title: string | null;
  brand: string | null;
  sku: string | null;
  condition: string | null;
  seller: string | null;
  categoryKey: string | null;
  /** Null: la página lo dice de forma que no se entiende. */
  available: boolean | null;
  price: { amount: string; currency: string } | null;
  /** Pone un precio de reclamo: se ve, pero no cambia el que tenía. */
  bait: boolean;
  raw: Prisma.InputJsonObject;
};
const STORED = {
  id: true, externalId: true, seenUrls: true, title: true, brand: true, sku: true, url: true, condition: true, categoryId: true,
  competitorId: true, available: true, absentDays: true, sellerNameEnc: true, archivedAt: true,
} satisfies Prisma.OfferSelect;
type Stored = Prisma.OfferGetPayload<{ select: typeof STORED }>;

/** Lo que hay que saber de toda la lectura para guardar un lote. */
type Whole = {
  categories: Map<string, string>;
  externalIds: ReadonlySet<string | null>;
  /** Direcciones que comparten varios productos: no identifican a ninguno. */
  shared: ReadonlySet<string>;
  /** Ofertas ya asignadas a un producto de esta lectura. */
  taken: ReadonlySet<string>;
};

export type SavedItems = {
  seenIds: string[];
  withoutPrice: number;
  /** Productos que están en la web pero no se pudieron leer: no son ausencias. */
  skipped: { externalIds: string[]; identities: string[] };
  /** Hay alguno que no se puede reconocer: no se sabe qué falta. */
  unknown: boolean;
};

/** PostgreSQL no admite el carácter nulo ni medio emoji. */
const storable = (text: string) => text.replace(/[\0\p{Cs}]/gu, '');

/** Una línea, sin control ni teléfonos. */
function clean(text: string | null, max: number, field?: 'reference'): string | null {
  if (text === null) return null;
  const line = maskPhones(text.replace(/[\s\p{Cc}]+/gu, ' ').trim(), field);
  return storable(line.slice(0, max)).trim() || null;
}

@Injectable()
export class PersistItems {
  constructor(
    private readonly db: TenantDb,
    private readonly cipher: ContactCipher,
    private readonly prices: OfferPriceService,
    private readonly offers: OffersService,
  ) {}

  /** `going` lanza un error si la lectura debe parar: se mira antes de cada lote. */
  async save(run: ActiveRun, recipe: Recipe, reading: RecipeReading, going: () => void): Promise<SavedItems> {
    const channel = await withRetry(() => this.db.run(run.tenantId, (tx) => tx.sourceChannel.findUniqueOrThrow({ where: { id: run.channelId }, select: { type: true, baseUrl: true } })));
    const privateSeller = isPrivateSeller({ channelType: channel.type, channelUrl: channel.baseUrl });
    const items = reading.items.map((item) => this.prepare(item, recipe, run, privateSeller));
    // Un precio de reclamo se leyó bien: no cuenta como fallo de la lectura.
    const saved: SavedItems = { seenIds: [], withoutPrice: items.filter((i) => !i.price && !i.bait).length, skipped: { externalIds: [], identities: [] }, unknown: false };
    for (const skip of reading.skipped) {
      const externalId = skip.externalId && this.publicId(skip.externalId);
      if (externalId) saved.skipped.externalIds.push(externalId);
      saved.skipped.identities.push(identityUrl(new URL(skip.url)));
    }
    for (const item of items) {
      if (item.externalId !== null) continue;
      if (item.identity) saved.skipped.identities.push(item.identity);
      else saved.unknown = true;
    }

    const uses = new Map<string, number>();
    for (const { identity } of items) if (identity) uses.set(identity, (uses.get(identity) ?? 0) + 1);
    const taken = new Set<string>();
    const whole: Whole = {
      categories: await this.categories(run, items),
      externalIds: new Set(items.map((i) => i.externalId)),
      shared: new Set([...uses].filter(([, n]) => n > 1).map(([url]) => url)),
      taken,
    };
    // Lo que dio problemas en un intento anterior se vuelve a anotar.
    await withRetry(() =>
      this.db.run(run.tenantId, async (tx) => {
        await lockRun(tx, run);
        await tx.rawItem.deleteMany({ where: { runId: run.id, status: { in: ['APARTADO', 'DUPLICADO'] } } });
      }),
    );
    for (let i = 0; i < items.length; i += BATCH) {
      going();
      const batch = items.slice(i, i + BATCH);
      const seen = await withRetry(() => this.db.run(run.tenantId, (tx) => this.saveBatch(tx, run, batch, whole)));
      for (const id of seen) taken.add(id);
    }
    saved.seenIds = [...taken];
    return saved;
  }

  private publicId(id: string): string | null {
    try {
      return this.cipher.publicId(storable(id)).slice(0, 2000);
    } catch {
      return null;
    }
  }

  private prepare(item: ReadItem, recipe: Recipe, run: ActiveRun, privateSeller: boolean): Prepared {
    const failed = (field: string) => item.errors.some((e) => e.field === field);
    const identity = identityUrl(new URL(item.url));
    // Sin enlace propio el motor pone la dirección del listado, que es la de todos.
    const own = readsDetailPages(recipe) || identity !== identityUrl(new URL(item.sourceUrl));
    const url = own ? siteLink(item.url, recipe.entryUrls[0]) : null;
    const currency = item.currency ?? (failed('currency') ? null : run.currency);
    const price = item.price && currency ? { amount: item.price, currency } : null;
    const bait = price !== null && isBaitPrice(price, privateSeller);
    const externalId = this.publicId(item.externalId);
    const fields = {
      title: clean(item.title, 300),
      brand: clean(item.brand, 80),
      sku: clean(item.sku, 120, 'reference'),
      condition: item.condition && CONDITION[item.condition],
    };
    // Lo escrito en la página, menos el nombre del vendedor.
    const texts = Object.entries(item.raw).flatMap(([k, v]) => (k === 'seller' ? [] : [[k, clean(v, 500, k === 'sku' ? 'reference' : undefined)] as const]));
    return {
      ...fields,
      externalId,
      identity: url && identity,
      identifiedBy: item.identifiedBy,
      url,
      seller: storable(item.seller?.slice(0, 200) ?? '') || null,
      categoryKey: item.categoryKey,
      // Está en la web: solo deja de estar disponible si la página lo dice.
      available: item.availability === null && failed('availability') ? null : item.availability !== 'OUT_OF_STOCK',
      price: price && !bait && this.isValid(price, run) ? price : null,
      bait,
      raw: {
        ...fields, externalId, price: item.price, currency: item.currency, availability: item.availability, categoryKey: clean(item.categoryKey, 120),
        texts: Object.fromEntries(texts), ...(bait ? { bait } : {}), errors: item.errors.map(({ field, code }) => ({ field, code })),
      },
    };
  }

  private isValid(price: { amount: string; currency: string }, run: ActiveRun): boolean {
    try {
      checkObservation({ ...price, date: run.day });
      return true;
    } catch {
      return false;
    }
  }

  /** `categoryKey` es la ruta de una categoría del catálogo («energia/paneles»); otra cosa no se asigna. */
  private async categories(run: ActiveRun, items: Prepared[]): Promise<Map<string, string>> {
    const paths = [...new Set(items.flatMap((i) => i.categoryKey ?? []))];
    if (paths.length === 0) return new Map();
    const rows = await withRetry(() =>
      this.db.run(run.tenantId, (tx) => tx.category.findMany({ where: { path: { in: paths }, archivedAt: null }, select: { id: true, path: true } })),
    );
    return new Map(rows.map((c) => [c.path, c.id]));
  }

  /** Devuelve las ofertas asignadas a los productos del lote. */
  private async saveBatch(tx: TenantTx, run: ActiveRun, batch: Prepared[], whole: Whole): Promise<string[]> {
    await lockRun(tx, run);
    const { channelId, tenantId } = run;
    const raw: Prisma.RawItemCreateManyInput[] = [];
    const note = (item: Prepared, status: 'PROCESADO' | 'APARTADO' | 'DUPLICADO', offerId: string | null, extra: Prisma.InputJsonObject = {}) =>
      raw.push({ tenantId, runId: run.id, url: item.url ?? '', capturedAt: run.startedAt, payload: { ...item.raw, ...extra }, status, offerId });

    const { created, updates } = await this.match(tx, channelId, batch, whole, note);
    const day = seenAt(run.day);
    const added = await tx.offer.createManyAndReturn({
      data: [...created].map(([id, i]) => ({
        id, tenantId, channelId, competitorId: run.competitorId, categoryId: (i.categoryKey && whole.categories.get(i.categoryKey)) || null,
        externalId: i.externalId!, title: i.title!, brand: i.brand, sku: i.sku, url: i.url, condition: i.condition, sellerNameEnc: this.encrypt(i.seller),
        seenUrls: i.identity ? [i.identity] : [], available: i.available ?? true, firstSeenAt: day, lastSeenAt: day,
      })),
      // Si una persona la dio de alta en este instante, se completa en la próxima lectura.
      skipDuplicates: true,
      select: { id: true },
    });
    const observed: { offer: { id: string }; obs: Observation; item: Prepared }[] = [];
    const observe = (id: string, item: Prepared) => {
      if (item.price) observed.push({ offer: { id }, obs: { ...item.price, date: run.day, runId: run.id }, item });
    };
    for (const { id } of added) {
      observe(id, created.get(id)!);
      note(created.get(id)!, 'PROCESADO', id, { new: true });
    }
    const changed = new Map<string, Prepared>();
    // En orden, como los bloqueos de observeMany: dos transacciones no se esperan entre sí.
    updates.sort((x, y) => (x.offer.id < y.offer.id ? -1 : 1));
    for (const { offer, item } of updates) {
      if (offer.archivedAt) {
        // Una persona la archivó: se reconoce para no crear otra, pero ni vuelve ni cambia.
        const ids = this.identity(offer, item);
        if (Object.keys(ids).length > 0) await tx.offer.update({ where: { id: offer.id }, data: ids });
        continue;
      }
      const data = this.changes(offer, item, run, whole.categories);
      const fields = Object.keys(data);
      if (fields.length > 0) await tx.offer.update({ where: { id: offer.id }, data });
      // Volver a verla no es un cambio de la oferta.
      if (fields.some((f) => f !== 'absentDays' && f !== 'lastAbsentOn')) changed.set(offer.id, item);
      observe(offer.id, item);
    }
    const results = await this.prices.observeMany(tx, observed);
    const priced = observed.filter((_, i) => results[i].changed);
    for (const { offer, item } of priced) if (!created.has(offer.id)) changed.set(offer.id, item);
    for (const [id, item] of changed) note(item, 'PROCESADO', id);
    if (raw.length > 0) await tx.rawItem.createMany({ data: raw });
    // Solo donde cambia el precio: la confianza que puso una persona vale mientras no cambie.
    const { confidence } = await this.offers.settings(tx, tenantId);
    await this.offers.applyConfidenceMany(tx, [...added, ...priced.map((p) => p.offer)].map((o) => o.id), confidence);
    return [...added, ...updates.map((u) => u.offer)].map((o) => o.id);
  }

  /** Qué oferta es cada producto: por su identificador y, si no, por las direcciones con que se vio. */
  private async match(
    tx: TenantTx, channelId: string, batch: Prepared[], whole: Whole,
    note: (item: Prepared, status: 'APARTADO' | 'DUPLICADO', offerId: string | null, extra?: Prisma.InputJsonObject) => void,
  ) {
    const own = (item: Prepared) => (item.identity && !whole.shared.has(item.identity) ? item.identity : null);
    const known = await tx.offer.findMany({
      where: { channelId, OR: [{ externalId: { in: batch.flatMap((i) => i.externalId ?? []) } }, { seenUrls: { hasSome: batch.flatMap((i) => own(i) ?? []) } }] },
      select: STORED,
    });
    const byId = new Map(known.map((o) => [o.externalId, o]));
    const taken = new Set(whole.taken);
    const created = new Map<string, Prepared>();
    const updates: { offer: Stored; item: Prepared }[] = [];
    for (const item of batch) {
      if (item.externalId === null) {
        note(item, 'APARTADO', null, { reason: 'CONTACT_ID' });
        continue;
      }
      let offer = byId.get(item.externalId);
      const url = own(item);
      if (!offer && url) {
        // El mismo producto con otro identificador, salvo que el anterior siga en la web.
        const same = known.filter((o) => o.seenUrls.includes(url) && !whole.externalIds.has(o.externalId));
        if (same.length === 1) offer = same[0];
      }
      if (offer && taken.has(offer.id)) {
        // Sin referencia, dos direcciones de una misma oferta son el mismo producto.
        if (item.identifiedBy === 'url') {
          note(item, 'DUPLICADO', offer.id);
          continue;
        }
        offer = undefined;
      }
      if (offer) {
        taken.add(offer.id);
        updates.push({ offer, item });
      } else if (item.title === null) {
        note(item, 'APARTADO', null, { reason: 'NO_TITLE' });
      } else {
        created.set(randomUUID(), item);
      }
    }
    return { created, updates };
  }

  /** Con qué se la reconocerá la próxima vez. */
  private identity(offer: Stored, item: Prepared): Pick<Prisma.OfferUncheckedUpdateInput, 'externalId' | 'seenUrls'> {
    return {
      ...(item.externalId !== offer.externalId ? { externalId: item.externalId! } : {}),
      ...(item.identity && !offer.seenUrls.includes(item.identity) ? { seenUrls: [...offer.seenUrls, item.identity].slice(-MAX_SEEN_URLS) } : {}),
    };
  }

  /** Solo lo que cambia. Un dato que hoy no se leyó no borra el que había. */
  private changes(offer: Stored, item: Prepared, run: ActiveRun, categories: Map<string, string>): Prisma.OfferUncheckedUpdateInput {
    const data: Prisma.OfferUncheckedUpdateInput = this.identity(offer, item);
    for (const field of ['title', 'brand', 'sku', 'url', 'condition'] as const) {
      const value = item[field];
      if (value !== null && value !== offer[field]) data[field] = value;
    }
    const categoryId = item.categoryKey && categories.get(item.categoryKey);
    if (categoryId && !offer.categoryId) data.categoryId = categoryId;
    if (run.competitorId && !offer.competitorId) data.competitorId = run.competitorId;
    // Estaba retirada por no verla y ha vuelto, aunque no se entienda si queda.
    const back = !offer.available && offer.absentDays >= ABSENT_DAYS_LIMIT;
    const available = item.available ?? (back || offer.available);
    if (available !== offer.available) data.available = available;
    if (offer.absentDays > 0) Object.assign(data, { absentDays: 0, lastAbsentOn: null });
    if (!offer.sellerNameEnc?.length) {
      const sellerNameEnc = this.encrypt(item.seller);
      if (sellerNameEnc) data.sellerNameEnc = sellerNameEnc;
    }
    return data;
  }

  /** Sin claves configuradas el nombre no se guarda: nunca en claro. */
  private encrypt(plain: string | null) {
    return plain && this.cipher.configured ? this.cipher.encrypt(plain) : null;
  }

  /**
   * Suma un día sin verse a las ofertas del canal que no salieron y retira las que
   * llegan al límite. Devuelve cuántas faltaron y cuántas dejaron de estar disponibles.
   */
  async countAbsences(tx: TenantTx, run: ActiveRun, saved: SavedItems): Promise<{ absent: number; retired: number }> {
    const { externalIds, identities } = saved.skipped;
    // Las anotadas a mano no vienen de la web: que no salgan no dice nada.
    const rows = await tx.$queryRaw<{ retired: boolean }[]>`
      UPDATE offer AS o SET
        absent_days = o.absent_days + 1, last_absent_on = ${run.day}::date, updated_at = now() AT TIME ZONE 'UTC',
        available = o.available AND o.absent_days + 1 < ${ABSENT_DAYS_LIMIT}
      FROM (SELECT id, available AS was_available FROM offer WHERE channel_id = ${run.channelId}::uuid ORDER BY id FOR UPDATE) AS prior
      WHERE o.id = prior.id AND o.archived_at IS NULL AND o.external_id NOT LIKE 'manual:%'
        AND (o.available OR o.absent_days < ${ABSENT_DAYS_LIMIT})
        AND (o.last_absent_on IS NULL OR o.last_absent_on < ${run.day}::date)
        AND NOT (o.id = ANY(${saved.seenIds}::uuid[]))
        AND NOT (o.external_id = ANY(${externalIds}::text[]))
        AND NOT (o.seen_urls && ${identities}::text[])
      RETURNING (prior.was_available AND NOT o.available) AS retired`;
    return { absent: rows.length, retired: rows.filter((r) => r.retired).length };
  }
}
