// Carga de los Excel de precios en dos pasos.
// - Vista previa: lee el archivo en un proceso aparte, dice qué pasaría con cada fila y
//   la guarda en memoria 30 minutos para esa persona y empresa.
// - Confirmar: carga justo eso. Antes de escribir se vuelve a calcular; si algo cambió
//   desde la vista previa, no se carga y se pide subir el archivo otra vez.
// - Va por trozos de ofertas enteras, cada uno en su transacción con su auditoría. Si
//   uno falla, lo anterior queda cargado y la respuesta lo dice (`complete: false`);
//   confirmar de nuevo sigue donde se quedó. Hasta 300 precios es un solo trozo: todo o nada.
// - Repetir una carga no duplica: una oferta es la misma por su canal y su externalId.
// Nombres y teléfonos se cifran al leer: ni en memoria quedan en claro, ni salen en la
// respuesta, los errores, la auditoría o los registros.
import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { AppError, conflict, notFound, unprocessable } from '../../core/errors/app-error.js';
import { ImportFileError } from '../../core/files/xlsx.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { normalize } from '../catalog/excel-import.js';
import { ProductsService, type UploadedXlsx } from '../catalog/products.service.js';
import { CompetitorsService } from './competitors.service.js';
import { ContactCipher } from './contact-cipher.js';
import { parseMarketXlsx, type FilePrice, type MarketFormat, type ParsedMarketFile, type ParsedMarketOffer } from './market-import.js';
import type { MarketImportCommitSchema, MarketImportPreviewSchema, MarketImportResultSchema } from './market.schemas.js';
import type { MasterMatcher } from './match-suggester.js';
import { MatchesService } from './matches.service.js';
import { OBSERVE_MAX, OfferPriceService, seenAt } from './offer-price.service.js';
import { OffersService } from './offers.service.js';
import { maskPhones } from './phone-mask.js';

const PREVIEW_TTL_MS = 30 * 60 * 1000;
/** Precios (y ofertas) en memoria entre todas las vistas previas: unos 100 MB como mucho. */
const MAX_PREVIEW_PRICES = 100_000;
/** Precios u ofertas por transacción. */
export const IMPORT_CHUNK = 300;

/** Canal al que van las ofertas de cada formato. No es una web que se lea. */
export const IMPORT_CHANNELS: Record<MarketFormat, { name: string; baseUrl: string }> = {
  PRECIOS: { name: 'Excel · Precios de la competencia', baseUrl: 'importacion:precios' },
  REVOLICO: { name: 'Excel · Ofertas de Revolico', baseUrl: 'importacion:revolico' },
};

type Bytes = Uint8Array<ArrayBuffer> | null;
/** Qué pasa con una oferta. Tiene que ser igual al confirmar que en la vista previa. */
type Plan = { exists: boolean; archived: boolean; /** La que ya está cargada tiene competencia, aunque se haya archivado o cambiado de nombre. */ hasCompetitor: boolean; competitorId: string | null; /** Hay varias competencias con ese nombre o teléfono: no se elige ni se crea otra. */ ambiguous: boolean; links: boolean; /** Ya cargada con un precio para varios modelos y sin marcar como dudosa. */ doubt: boolean; added: boolean[]; usdMissing: boolean[] };
type StoredOffer = Omit<ParsedMarketOffer, 'key' | 'seller' | 'phone' | 'category' | 'observations'> & {
  externalId: string;
  sellerKey: string | null;
  sellerNameEnc: Bytes;
  sellerPhoneEnc: Bytes;
  phoneHash: string | null;
  categoryId: string | null;
  prices: FilePrice[];
};
type PlannedOffer = StoredOffer & { plan: Plan };
type Result = z.infer<typeof MarketImportResultSchema>;
type StoredPreview = {
  id: string;
  tenantId: string;
  userId: string;
  fileName: string;
  format: MarketFormat;
  /** Lo que falta por cargar. */
  offers: PlannedOffer[];
  /** Ofertas de toda la carga. */
  total: number;
  size: number;
  expiresAt: number;
  result: Result;
  /** Competencias creadas por esta carga: clave del vendedor -> id. */
  created: Map<string, string>;
  chunks: number;
  /** La carga en curso o ya terminada: confirmar otra vez devuelve lo mismo. */
  running: Promise<Result> | null;
};

/**
 * Vistas previas en memoria del proceso: una por persona y empresa, la nueva sustituye a
 * la anterior. Si no caben, 429 sin expulsar las de otros. Al reiniciar se pierden.
 */
export class MarketPreviewStore {
  private readonly items = new Map<string, StoredPreview>();

  constructor(private readonly max = MAX_PREVIEW_PRICES) {}

  put(entry: Pick<StoredPreview, 'tenantId' | 'userId' | 'fileName' | 'format' | 'offers' | 'result'>, now = Date.now()): StoredPreview {
    const size = entry.offers.reduce((n, o) => n + 1 + o.prices.length, 0);
    let used = size;
    const replaced: string[] = [];
    for (const [id, p] of this.items) {
      if (p.expiresAt <= now) this.items.delete(id);
      else if (p.tenantId === entry.tenantId && p.userId === entry.userId) replaced.push(id);
      else used += p.size;
    }
    if (used > this.max) throw new AppError(429, 'IMPORT_BUSY', 'Hay demasiadas importaciones en curso: prueba de nuevo en unos minutos');
    for (const id of replaced) this.items.delete(id);
    const stored: StoredPreview = { ...entry, id: randomUUID(), total: entry.offers.length, size, expiresAt: now + PREVIEW_TTL_MS, created: new Map(), chunks: 0, running: null };
    this.items.set(stored.id, stored);
    return stored;
  }

  get(id: string, tenantId: string, userId: string, now = Date.now()): StoredPreview | null {
    const p = this.items.get(id);
    return p && p.expiresAt > now && p.tenantId === tenantId && p.userId === userId ? p : null;
  }
}

const changedSincePreview = () => conflict('IMPORT_CHANGED', 'Las ofertas, las competencias o las tasas han cambiado desde la vista previa: vuelve a subir el archivo');
const samePlan = (a: Plan, b: Plan) => JSON.stringify(a) === JSON.stringify(b);
const count = (list: boolean[]) => list.filter(Boolean).length;
const touches = (p: Plan) => p.exists && (p.links || p.doubt || p.added.includes(true));
/** Su vendedor se puede dar de alta: ni ella ni nadie tienen ya competencia para él. */
const unowned = (p: Plan) => !p.archived && !p.hasCompetitor && !p.competitorId && !p.ambiguous;
const ARCHIVED_OFFER = 'Esta oferta está archivada: no se carga';

/** Alta de un vendedor de Revolico como competencia. Su `numero` no se repite aunque se le cambie el nombre. */
const PRIVATE_SELLER_ACTION = 'competidores.registrar_vendedor';
const PRIVATE_SELLER = 'Revolico · Vendedor ';

/** Lo que haría una carga, sin escribir ni guardar nada. */
export type ImportCheck = {
  parsed: ParsedMarketFile;
  /** Filas que el archivo trae mal. Las de una oferta archivada no cuentan: es decisión de una persona. */
  fileErrors: number;
  archived: number;
  /** Primer día con un precio que quedaría sin USD, por no tener tasa. */
  usdMissingFrom: string | null;
  /** Hay algo que cargar o que unir. */
  pending: boolean;
};

/** Trozos de ofertas enteras. Las de igual título van seguidas: la confianza las compara entre sí. */
export function chunkOffers<T extends { title: string; prices: unknown[] }>(offers: readonly T[], max = IMPORT_CHUNK): T[][] {
  const key = new Map(offers.map((o) => [o, o.title.toLowerCase()]));
  const sorted = [...offers].sort((a, b) => (key.get(a)! < key.get(b)! ? -1 : key.get(a)! > key.get(b)! ? 1 : 0));
  const chunks: T[][] = [];
  let size = Infinity;
  for (const o of sorted) {
    const weight = Math.max(1, o.prices.length);
    if (size + weight > max) {
      chunks.push([]);
      size = 0;
    }
    chunks.at(-1)!.push(o);
    size += weight;
  }
  return chunks;
}

@Injectable()
export class MarketImportService {
  private readonly logger = new Logger(MarketImportService.name);

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly cipher: ContactCipher,
    private readonly prices: OfferPriceService,
    private readonly offers: OffersService,
    private readonly matches: MatchesService,
    private readonly previews: MarketPreviewStore,
  ) {}

  // ---------- Vista previa ----------
  async preview(ctx: RequestCtx, file: UploadedXlsx | undefined, currency?: string): Promise<z.infer<typeof MarketImportPreviewSchema>> {
    ProductsService.assertXlsx(file);
    const tenantId = tenantOf(ctx);
    const { parsed, offers, competitors, unregistered } = await this.analyze(tenantId, file, currency);
    const rows = this.describeRows(parsed, offers, competitors);
    const invalid = rows.filter((r) => r.status === 'ERROR').length;
    const good = offers.filter((o) => !o.plan.archived);
    const counts = {
      total: rows.length,
      valid: rows.length - invalid,
      invalid,
      offersToCreate: good.filter((o) => !o.plan.exists).length,
      offersToUpdate: good.filter((o) => touches(o.plan)).length,
      pricesToAdd: good.reduce((n, o) => n + count(o.plan.added), 0),
      usdMissing: good.reduce((n, o) => n + count(o.plan.usdMissing), 0),
    };
    const fileName = maskPhones(file.originalname.replace(/\p{Cc}/gu, ' ')).slice(0, 200);
    const result: Result = { complete: false, message: null, offersCreated: 0, offersUpdated: 0, pricesAdded: 0, usdMissing: 0, competitorsCreated: 0, suggestions: 0, skipped: invalid, offersPending: good.length };
    const stored = this.previews.put({ tenantId, userId: ctx.userId, fileName, format: parsed.format, offers: good, result });
    const summary = { previewId: stored.id, fileName, format: parsed.format, ...counts };
    // La ruta va sin transacción única (@SkipAuditTx): leer el archivo puede tardar más que ella.
    await this.audit.record({ tenantId, actorType: 'PERSON', actorId: ctx.userId, action: 'ofertas.importar.vista_previa', entityType: 'import_preview', entityId: stored.id, after: summary });
    return {
      ...summary, sheets: parsed.sheets, ignoredSheets: parsed.ignoredSheets, needsCurrency: parsed.needsCurrency, fileRate: parsed.fileRate,
      expiresAt: new Date(stored.expiresAt).toISOString(), unregisteredSellers: unregistered, rows,
    };
  }

  private async analyze(tenantId: string, file: UploadedXlsx, currency?: string) {
    const parsed = await this.parse(file.buffer, currency);
    return this.db.run(tenantId, async (tx) => {
      const stored = this.protect(parsed.format, parsed.offers, await this.categories(tx));
      const plans = await this.plan(tx, tenantId, parsed.format, stored);
      const ids = [...new Set(plans.flatMap((p) => p.competitorId ?? []))];
      const names = await tx.competitor.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
      const planned: PlannedOffer[] = stored.map((o, i) => ({ ...o, plan: plans[i] }));
      const free = planned.filter((o) => o.sellerKey && !o.privateSeller && !o.plan.competitorId && !o.plan.ambiguous && !o.plan.archived);
      return { parsed, offers: planned, competitors: new Map(names.map((c) => [c.id, c])), unregistered: new Set(free.map((o) => o.sellerKey)).size };
    });
  }

  /** Para la carga por orden: qué falta por hacer con ese archivo. No escribe, ni siquiera auditoría. */
  async check(ctx: RequestCtx, file: UploadedXlsx): Promise<ImportCheck> {
    ProductsService.assertXlsx(file);
    const { parsed, offers } = await this.analyze(tenantOf(ctx), file);
    const good = offers.filter((o) => !o.plan.archived);
    return {
      parsed,
      fileErrors: parsed.rows.filter((r) => r.errors.length > 0).length,
      archived: offers.length - good.length,
      usdMissingFrom: good.flatMap((o) => o.prices.filter((_, i) => o.plan.usdMissing[i]).map((p) => p.date)).sort()[0] ?? null,
      pending: good.some((o) => !o.plan.exists || touches(o.plan) || (o.sellerKey !== null && !o.privateSeller && unowned(o.plan))),
    };
  }

  /**
   * Da de alta como competencia a cada vendedor particular del archivo que tenga teléfono:
   * una por teléfono, con un nombre que no dice quién es. Solo lo pide la carga por orden;
   * después, la carga une sus ofertas por el teléfono. Todos o ninguno, así que un corte no
   * deja números sueltos. Quien ya tenga ese teléfono, aunque esté archivado, no se repite.
   */
  async registerPrivateSellers(ctx: RequestCtx, parsed: ParsedMarketFile, note: string): Promise<number> {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      await this.lock(tx, tenantId);
      const offers = this.protect(parsed.format, parsed.offers, () => null);
      const plans = await this.plan(tx, tenantId, parsed.format, offers);
      const sellers = new Map<string, { offer: StoredOffer; places: string[] }>();
      offers.forEach((o, i) => {
        if (!o.privateSeller || !o.phoneHash || !unowned(plans[i])) return;
        const seller = sellers.get(o.phoneHash) ?? { offer: o, places: [] };
        sellers.set(o.phoneHash, seller);
        if (o.province) seller.places.push(o.province);
      });
      const known = await tx.competitorContact.findMany({ where: { phoneHash: { in: [...sellers.keys()] } }, select: { phoneHash: true } });
      for (const c of known) sellers.delete(c.phoneHash!);
      if (sellers.size === 0) return 0;

      const registered = await tx.auditEvent.findMany({ where: { action: PRIVATE_SELLER_ACTION, entityType: 'competitor' }, select: { after: true } });
      const named = await tx.competitor.findMany({ where: { name: { startsWith: PRIVATE_SELLER } }, select: { name: true } });
      const used = [...registered.map((e) => Number((e.after as { numero?: number } | null)?.numero)), ...named.map((c) => Number.parseInt(c.name.slice(PRIVATE_SELLER.length), 10))];
      let numero = used.reduce((max, n) => (n > max ? n : max), 0);
      const rows = [...sellers].map(([phoneHash, { offer, places }]) => {
        numero++;
        const place = mostCommon(places);
        return { id: randomUUID(), numero, name: `${PRIVATE_SELLER}${numero}${place ? ` · ${place}` : ''}`, province: place, phoneHash, offer };
      });
      await tx.competitor.createMany({ data: rows.map(({ id, name, province }) => ({ id, tenantId, name, province, channels: ['Revolico'] })) });
      await tx.competitorContact.createMany({ data: rows.map(({ id, phoneHash, offer }) => ({ tenantId, competitorId: id, nameEnc: offer.sellerNameEnc, phoneEnc: offer.sellerPhoneEnc, phoneHash })) });
      await this.audit.recordMany(
        rows.map(({ id, numero, name, province }) => ({ tenantId, actorType: 'PERSON', actorId: ctx.userId, userId: ctx.userId, action: PRIVATE_SELLER_ACTION, entityType: 'competitor', entityId: id, after: { name, province, numero, telefono: true, nota: note } })),
        tx,
      );
      return rows.length;
    });
  }

  /** De una en una por empresa: dos personas con el mismo archivo no lo cargan dos veces. */
  private async lock(tx: TenantTx, tenantId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mercado:importar:${tenantId}`}, 0))`;
  }

  private async parse(buffer: Buffer, currency?: string) {
    try {
      return await parseMarketXlsx(buffer, { currency });
    } catch (err) {
      if (!(err instanceof ImportFileError)) throw err;
      throw err.code === 'IMPORT_BUSY' ? new AppError(429, err.code, err.message) : unprocessable(err.code, err.message);
    }
  }

  /** Categoría por su nombre o por el final de su ruta («Paneles»), si solo hay una. */
  async categories(tx: TenantTx): Promise<(name: string | null) => string | null> {
    const found = new Map<string, Set<string>>();
    for (const c of await tx.category.findMany({ where: { archivedAt: null }, select: { id: true, name: true, path: true } })) {
      for (const key of [normalize(c.name), normalize(c.path.split('/').at(-1)!)]) found.set(key, (found.get(key) ?? new Set()).add(c.id));
    }
    return (name) => {
      const ids = name ? found.get(normalize(name)) : undefined;
      return ids?.size === 1 ? [...ids][0] : null;
    };
  }

  /** Cambia nombres, teléfonos y claves por lo que se puede guardar. */
  private protect(format: MarketFormat, offers: ParsedMarketOffer[], categoryOf: (name: string | null) => string | null): StoredOffer[] {
    if (offers.some((o) => o.seller || o.phone)) this.cipher.assertConfigured();
    // Un vendedor escrito de dos formas se guarda como la primera vez.
    const names = new Map<string, Bytes>();
    const nameOf = (seller: string) => {
      const key = this.sellerKey(seller);
      if (!names.has(key)) names.set(key, this.cipher.encrypt(seller));
      return names.get(key)!;
    };
    return offers.map(({ key, seller, phone, category, observations, ...o }) => ({
      ...o,
      // En Precios la clave lleva el nombre del vendedor; en Revolico, el anuncio puede ser un teléfono.
      externalId: format === 'PRECIOS' ? `precios:${this.cipher.stableKey(key)}` : key.length <= 300 ? this.cipher.publicId(key) : `anuncio:${this.cipher.stableKey(key)}`,
      sellerKey: seller ? this.sellerKey(seller) : null,
      sellerNameEnc: seller ? nameOf(seller) : null,
      sellerPhoneEnc: phone ? this.cipher.encrypt(phone) : null,
      phoneHash: phone ? this.cipher.phoneHash(phone) : null,
      categoryId: categoryOf(category),
      prices: observations.map(({ date, amount, currency }) => ({ date, amount, currency })),
    }));
  }

  private sellerKey(name: string) {
    return this.cipher.stableKey(CompetitorsService.nameKey(name));
  }

  /** Qué pasaría ahora mismo con cada oferta. No escribe. */
  private async plan(tx: TenantTx, tenantId: string, format: MarketFormat, offers: StoredOffer[]): Promise<Plan[]> {
    const channel = await this.channel(tx, format);
    const existing = new Map(
      channel
        ? (await tx.offer.findMany({ where: { channelId: channel.id, externalId: { in: offers.map((o) => o.externalId) } }, select: { id: true, externalId: true, archivedAt: true, competitorId: true, confidence: true, currentPrice: true, currency: true } })).map((o) => [o.externalId, o])
        : [],
    );
    // Un nombre o un teléfono de dos competencias no dice cuál es: no se une con ninguna.
    const owners = new Map<string, Set<string>>();
    const own = (key: string, id: string) => owners.set(key, (owners.get(key) ?? new Set()).add(id));
    if (offers.some((o) => o.sellerKey && !o.privateSeller)) {
      for (const c of await tx.competitor.findMany({ where: { archivedAt: null }, select: { id: true, name: true } })) own(this.sellerKey(c.name), c.id);
    }
    const hashes = [...new Set(offers.flatMap((o) => o.phoneHash ?? []))];
    if (hashes.length > 0) {
      const contacts = await tx.competitorContact.findMany({ where: { phoneHash: { in: hashes }, archivedAt: null, competitor: { archivedAt: null } }, select: { phoneHash: true, competitorId: true } });
      for (const c of contacts) own(`tel:${c.phoneHash}`, c.competitorId);
    }
    const ownersOf = (o: StoredOffer) => [...((o.phoneHash && owners.get(`tel:${o.phoneHash}`)) || (o.sellerKey && !o.privateSeller && owners.get(o.sellerKey)) || [])];
    const items = offers.flatMap((o, i) => {
      const old = existing.get(o.externalId);
      return o.prices.map((obs) => ({ offer: old ? { id: old.id } : { id: `nueva:${i}`, newOn: firstDay(o) }, obs }));
    });
    const results = (await this.prices.previewMany(tx, tenantId, items)).values();
    const unmarked = offers.flatMap((o) => {
      const old = o.sharedPrice ? existing.get(o.externalId) : undefined;
      return old && !old.archivedAt && old.confidence !== 'DUDOSO' ? [old.id] : [];
    });
    const decided = await this.confidenceSetByPerson(tx, unmarked);
    return offers.map((o) => {
      const old = existing.get(o.externalId);
      const found = ownersOf(o);
      const competitorId = found.length === 1 ? found[0] : null;
      const seen = o.prices.map(() => results.next().value!);
      // El precio compartido es el vigente, o lo será al cargar: si una persona puso otro después, no se toca.
      const last = o.prices.at(-1);
      const current = seen.at(-1)?.changed || (last !== undefined && old?.currency?.trim() === last.currency && old.currentPrice?.toFixed(4) === last.amount);
      return {
        exists: old !== undefined, archived: Boolean(old?.archivedAt), hasCompetitor: Boolean(old?.competitorId), competitorId, ambiguous: found.length > 1, links: old !== undefined && old.competitorId === null && competitorId !== null,
        doubt: old !== undefined && unmarked.includes(old.id) && !decided.has(old.id) && Boolean(current),
        added: seen.map((r) => r.added), usdMissing: seen.map((r) => r.added && r.usdMissing),
      };
    });
  }

  /** De esas ofertas, a cuáles les cambió la confianza una persona. */
  private async confidenceSetByPerson(tx: TenantTx, offerIds: string[]): Promise<Set<string>> {
    if (offerIds.length === 0) return new Set();
    const events = await tx.auditEvent.findMany({ where: { entityType: 'offer', entityId: { in: offerIds }, actorType: { not: 'SYSTEM' } }, select: { entityId: true, before: true, after: true } });
    const of = (view: unknown) => (view as { confidence?: string } | null)?.confidence;
    return new Set(events.filter((e) => of(e.before) !== undefined && of(e.after) !== undefined && of(e.before) !== of(e.after)).map((e) => e.entityId));
  }

  private async channel(tx: TenantTx, format: MarketFormat) {
    const channel = await tx.sourceChannel.findFirst({ where: { baseUrl: IMPORT_CHANNELS[format].baseUrl, scopeKey: '' }, select: { id: true, archivedAt: true } });
    // Lo archivó una persona: cargar en él dejaría ofertas en un canal que no se ve.
    if (channel?.archivedAt) throw conflict('CHANNEL_ARCHIVED', `El canal «${IMPORT_CHANNELS[format].name}» está archivado: recupéralo en Recogida antes de cargar el archivo`);
    return channel;
  }

  private describeRows(parsed: ParsedMarketFile, offers: PlannedOffer[], competitors: Map<string, { id: string; name: string }>) {
    const added = new Map<number, number>();
    parsed.offers.forEach((o, i) => o.observations.forEach((obs, n) => added.set(obs.row, (added.get(obs.row) ?? 0) + (offers[i].plan.added[n] ? 1 : 0))));
    const byKey = new Map(parsed.offers.map((o, i) => [o.key, offers[i]]));
    const started = new Set<PlannedOffer>();
    return parsed.rows.map((r, i) => {
      const offer = r.errors.length === 0 && r.key !== null ? byKey.get(r.key) : undefined;
      const errors = offer?.plan.archived ? [ARCHIVED_OFFER] : r.errors;
      const warnings = [...r.warnings];
      const first = offer !== undefined && !started.has(offer);
      if (offer) started.add(offer);
      if (first && offer.plan.links) warnings.push('La oferta ya estaba: se une a su competencia');
      if (first && offer.plan.ambiguous) warnings.push('Hay varias competencias con ese nombre o teléfono: la oferta queda sin competencia');
      const pricesToAdd = errors.length > 0 ? 0 : (added.get(i) ?? 0);
      let status: 'NUEVA' | 'ACTUALIZA' | 'SIN_CAMBIOS' | 'ERROR' = 'SIN_CAMBIOS';
      if (errors.length > 0) status = 'ERROR';
      else if (first && !offer.plan.exists) status = 'NUEVA';
      else if (pricesToAdd > 0 || (first && (offer.plan.links || offer.plan.doubt))) status = 'ACTUALIZA';
      const competitor = offer?.plan.competitorId ? (competitors.get(offer.plan.competitorId) ?? null) : null;
      const seller = !offer ? null : competitor ? ('COMPETENCIA' as const) : offer.privateSeller ? ('PARTICULAR' as const) : ('SIN_REGISTRAR' as const);
      return { sheet: r.sheet, row: r.row, status, title: r.title, date: r.day, price: r.price?.amount ?? null, currency: r.price?.currency ?? null, pricesToAdd, seller, competitor, errors, warnings };
    });
  }

  // ---------- Confirmar ----------
  async commit(ctx: RequestCtx, input: z.infer<typeof MarketImportCommitSchema>): Promise<Result> {
    const p = this.previews.get(input.previewId, tenantOf(ctx), ctx.userId);
    if (!p) throw notFound('La vista previa no existe o ha caducado: vuelve a subir el archivo');
    if (!p.running) {
      if (p.offers.length === 0) throw unprocessable('IMPORT_EMPTY', 'No hay filas válidas que importar');
      const run = this.load(ctx, p, input.createCompetitors);
      p.running = run;
      // Entera, se queda: confirmar otra vez devuelve el mismo resultado sin cargar nada.
      const again = () => (p.running = null);
      run.then((r) => (r.complete ? undefined : again()), again);
    }
    return p.running;
  }

  private async load(ctx: RequestCtx, p: StoredPreview, createCompetitors: boolean): Promise<Result> {
    const chunks = chunkOffers(p.offers);
    let matcher: MasterMatcher;
    try {
      matcher = await this.db.run(p.tenantId, async (tx) => {
        // Antes de escribir nada: lo que haya cambiado se dice sin dejar una parte cargada.
        if (chunks.length > 1) this.assertUnchanged(p, p.offers, await this.plan(tx, p.tenantId, p.format, p.offers));
        return this.matches.loadMatcher(tx);
      });
      for (const chunk of chunks) {
        const done = await this.db.run(p.tenantId, (tx) => this.write(tx, ctx, p, chunk, createCompetitors, matcher));
        for (const [key, id] of done.created) p.created.set(key, id);
        p.chunks++;
        const r = p.result;
        r.offersCreated += done.counts.ofertasNuevas;
        r.offersUpdated += done.counts.ofertasActualizadas;
        r.pricesAdded += done.counts.precios;
        r.usdMissing += done.counts.sinUsd;
        r.competitorsCreated += done.created.size;
        r.suggestions += done.counts.sugerencias;
        r.offersPending -= chunk.length;
        const loaded = new Set(chunk);
        p.offers = p.offers.filter((o) => !loaded.has(o));
      }
    } catch (err) {
      const reason = this.explain(err, p.chunks > 0);
      if (p.chunks === 0) throw reason;
      const next = reason.code === 'IMPORT_CHANGED' ? 'Vuelve a subir el archivo: lo ya cargado saldrá sin cambios.' : 'Confirma otra vez para seguir donde se quedó.';
      return { ...p.result, complete: false, message: `Carga incompleta: faltan ${p.result.offersPending} ofertas de ${p.total}. ${reason.message}. ${next}` };
    }
    p.size = 0;
    p.result.complete = true;
    return { ...p.result };
  }

  /** Motivo de un fallo sin nada del archivo: un error de la base puede llevar los datos. */
  private explain(err: unknown, started: boolean): AppError {
    if (err instanceof AppError) return err;
    const code = err instanceof Prisma.PrismaClientKnownRequestError ? err.code : (err as Error)?.name;
    this.logger.error(`Carga de precios interrumpida: ${code}`);
    if (code === 'P2002') return changedSincePreview();
    return new AppError(503, 'IMPORT_INTERRUPTED', `La base de datos tardó demasiado o no respondió${started ? '' : ': no se ha cargado nada, confirma otra vez'}`);
  }

  private assertUnchanged(p: StoredPreview, offers: PlannedOffer[], now: Plan[]) {
    // Las competencias que ha creado esta misma carga no son un cambio.
    const mine = new Set(p.created.values());
    offers.forEach((o, i) => {
      const plan = now[i].competitorId && mine.has(now[i].competitorId!) ? { ...now[i], competitorId: null, links: false } : now[i];
      if (!samePlan(o.plan, plan)) throw changedSincePreview();
    });
  }

  private async write(tx: TenantTx, ctx: RequestCtx, p: StoredPreview, chunk: PlannedOffer[], createCompetitors: boolean, matcher: MasterMatcher) {
    const { tenantId } = p;
    await this.lock(tx, tenantId);
    this.assertUnchanged(p, chunk, await this.plan(tx, tenantId, p.format, chunk));
    const channel =
      (await this.channel(tx, p.format)) ??
      (await tx.sourceChannel.create({ data: { tenantId, ...IMPORT_CHANNELS[p.format], type: 'IMPORTACION', status: 'ACTIVO' }, select: { id: true } }));

    const created = new Map<string, string>();
    if (createCompetitors) {
      for (const o of chunk) {
        if (!o.sellerKey || o.privateSeller || !unowned(o.plan) || p.created.has(o.sellerKey) || created.has(o.sellerKey)) continue;
        created.set(o.sellerKey, randomUUID());
        await tx.competitor.create({ data: { id: created.get(o.sellerKey), tenantId, name: maskPhones(this.cipher.decrypt(o.sellerNameEnc)!) } });
      }
    }
    const competitorOf = (o: PlannedOffer) => o.plan.competitorId ?? (o.sellerKey && !o.privateSeller && !o.plan.ambiguous ? (created.get(o.sellerKey) ?? p.created.get(o.sellerKey)) : undefined) ?? null;

    const found = await tx.offer.findMany({ where: { channelId: channel.id, externalId: { in: chunk.map((o) => o.externalId) } }, select: { id: true, externalId: true, note: true, categoryId: true, province: true, competitorId: true, lastSeenAt: true } });
    const existing = new Map(found.map((o) => [o.externalId, o]));
    const ids = new Map(chunk.map((o) => [o, existing.get(o.externalId)?.id ?? randomUUID()]));
    const fresh = chunk.filter((o) => !o.plan.exists);
    await tx.offer.createMany({
      data: fresh.map((o) => ({
        id: ids.get(o)!, tenantId, channelId: channel.id, externalId: o.externalId, competitorId: competitorOf(o), categoryId: o.categoryId,
        title: o.title, brand: o.brand, sku: o.model, sellerNameEnc: o.sellerNameEnc, sellerPhoneEnc: o.sellerPhoneEnc, phoneHash: o.phoneHash,
        province: o.province, note: o.note, condition: o.condition, url: o.url,
        firstSeenAt: seenAt(firstDay(o)), lastSeenAt: seenAt(o.prices.length > 0 ? firstDay(o) : o.days.at(-1)!),
      })),
    });
    let updated = 0;
    for (const o of chunk) {
      const old = existing.get(o.externalId);
      if (!old) continue;
      const competitorId = old.competitorId === null ? competitorOf(o) : null;
      const adds = o.plan.added.includes(true);
      if (!adds && !competitorId && !o.plan.doubt) continue;
      updated++;
      // Lo que una persona haya escrito se respeta: solo se rellena lo vacío. La
      // condición y el enlace van con el precio, si es más reciente que el que había.
      const newer = adds && seenAt(o.days.at(-1)!) > old.lastSeenAt;
      await tx.offer.update({
        where: { id: old.id },
        data: {
          ...(competitorId ? { competitorId } : {}),
          ...(o.plan.doubt ? { confidence: 'DUDOSO' as const } : {}),
          ...(adds ? { note: old.note ?? o.note, categoryId: old.categoryId ?? o.categoryId, province: old.province ?? o.province } : {}),
          ...(newer && o.condition ? { condition: o.condition } : {}),
          ...(newer && o.url ? { url: o.url } : {}),
        },
      });
    }

    const items = chunk.flatMap((o) => o.prices.map((obs, n) => ({ offer: { id: ids.get(o)! }, obs, added: o.plan.added[n] })));
    // Por fecha en todo el trozo: un grupo no puede traer un precio anterior a los ya guardados.
    items.sort((a, b) => (a.obs.date < b.obs.date ? -1 : a.obs.date > b.obs.date ? 1 : 0));
    for (let i = 0; i < items.length; i += OBSERVE_MAX) {
      const group = items.slice(i, i + OBSERVE_MAX);
      const results = await this.prices.observeMany(tx, group);
      if (results.some((r, n) => r.added !== group[n].added)) throw changedSincePreview();
    }
    const freshIds = fresh.map((o) => ids.get(o)!);
    const shared = new Set(chunk.filter((o) => o.sharedPrice).map((o) => ids.get(o)!));
    await this.offers.applyConfidenceMany(tx, freshIds, (await this.offers.settings(tx, tenantId)).confidence, shared);
    const suggested = await this.matches.suggestFor(tx, tenantId, freshIds, matcher);
    const counts = {
      ofertasNuevas: fresh.length,
      ofertasActualizadas: updated,
      precios: chunk.reduce((n, o) => n + count(o.plan.added), 0),
      sinUsd: chunk.reduce((n, o) => n + count(o.plan.usdMissing), 0),
      sugerencias: suggested.created,
      precioCompartido: chunk.filter((o) => o.sharedPrice && (!o.plan.exists || o.plan.doubt)).length,
    };
    await this.audit.record(
      {
        tenantId, actorType: 'PERSON', actorId: ctx.userId, action: 'ofertas.importar', entityType: 'import_preview', entityId: p.id,
        after: { archivo: p.fileName, formato: p.format, trozo: p.chunks + 1, ofertasPendientes: p.offers.length - chunk.length, ...counts, competenciasNuevas: [...created.values()] },
      },
      tx,
    );
    return { created, counts };
  }
}

/** Día en que se crea la oferta: el de su primer precio o, sin ninguno, el primero en que se vio. */
const firstDay = (o: Pick<StoredOffer, 'prices' | 'days'>) => o.prices[0]?.date ?? o.days[0];

/** El que más se repite; con empate, el primero. */
function mostCommon(values: string[]): string | null {
  const times = new Map<string, number>();
  for (const v of values) times.set(v, (times.get(v) ?? 0) + 1);
  return [...times].reduce<[string, number] | null>((best, e) => (best && best[1] >= e[1] ? best : e), null)?.[0] ?? null;
}
