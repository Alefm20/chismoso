// Carga por orden de la competencia documentada (src/seed-market.ts), para Docker: los dos
// Excel de una carpeta, los vendedores de Revolico, los modelos comunes y sus uniones.
// - Usa los mismos servicios que las pantallas, con su auditoría, en nombre de la persona
//   dueña de la empresa principal, que aprobó este plan.
// - Corre en cada arranque: un archivo ya cargado, por su contenido, no se vuelve a importar,
//   y lo que decidió una persona se respeta. Lo que sí se repite siempre es unir los productos
//   nuestros que aún no tengan modelo.
// - La marca de archivo cargado es un evento de auditoría, que nadie puede borrar. Se escribe
//   al terminar todo.
// - Antes de escribir comprueba todo lo que puede fallar. Cada paso va en transacciones
//   cortas; si se corta, repetir la orden sigue donde se quedó.
// - Ni el resumen ni los errores llevan nombres, teléfonos, títulos o rutas.
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { requestScope, tenantOf, writeScope, type AuditDraft, type RequestCtx } from '../../core/context/request-context.js';
import { AppError } from '../../core/errors/app-error.js';
import { ImportFileError } from '../../core/files/xlsx.js';
import { PrismaService, type TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { MAX_IMPORT_BYTES, ProductsService, type UploadedXlsx } from '../catalog/products.service.js';
import { storeOrigin } from '../store/tiodomin.config.js';
import { commonModels, modelKey, soleModel, type CommonModel } from './common-models.js';
import { IMPORT_CHANNELS, MarketImportService, type ImportCheck } from './market-import.service.js';
import { parseMarketXlsx, type MarketFormat, type ParsedMarketFile } from './market-import.js';
import type { Measures } from './match-suggester.js';
import { MatchesService } from './matches.service.js';

const PLAN = '83b3fc6eba86';
const NOTE = `Carga por orden, autorizada por la persona dueña al aprobar el plan ${PLAN}`;
const MATCH_NOTE = `Marca y modelo exactos, sin avisos. Confirmado por orden: la persona dueña lo autorizó al aprobar el plan ${PLAN}`;

const FORMATS: MarketFormat[] = ['PRECIOS', 'REVOLICO'];
const LABEL: Record<MarketFormat, string> = { PRECIOS: 'precios de la competencia', REVOLICO: 'ofertas de Revolico' };
/** Un archivo cargado hasta el final. Su entityId es el sha256 del contenido. */
export const SEED_FILE_ACTION = 'mercado.semilla.archivo';
const SEED_FILE = 'market_file';
const MAX_STORE_WAIT_MS = 15 * 60_000;
const STORE_POLL_MS = 5_000;
const MAX_DEPTH = 8;
const MAX_FILES = 500;
const ATTRIBUTE: Partial<Record<keyof Measures, string>> = { W: 'potencia_w', kWh: 'capacidad_kwh', V: 'voltaje_v', A: 'corriente_a', m: 'longitud_m', mm2: 'seccion_mm2' };

/** Algo que tiene que arreglar quien lanza la orden. Su texto se puede enseñar tal cual. */
export class SeedError extends Error {}

export type SeedSummary = {
  archivos: { cargados: number; yaCargados: number; ignorados: number };
  /** Lo que ha añadido esta vez. */
  nuevo: { ofertas: number; precios: number; competencias: number; vendedoresRevolico: number; modelos: number; unionesConfirmadas: number; productosUnidos: number };
  ofertasActualizadas: number;
  ofertasArchivadasSinTocar: number;
  /** Cómo queda la empresa. */
  total: { ofertas: number; precios: number; preciosSinUsd: number; competencias: number; ofertasUnidas: number; ofertasPorEmparejar: number };
  /** Algo que quedó sin hacer y que se hará en el próximo arranque. */
  aviso?: string;
};
export type SeedOptions = { /** Esperar a que termine la lectura de la tienda antes de unir sus productos. */ waitForStore?: boolean; maxWaitMs?: number; pollMs?: number };
type SeedFile = UploadedXlsx & { hash: string };

@Injectable()
export class MarketSeedService {
  private readonly logger = new Logger(MarketSeedService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly imports: MarketImportService,
    private readonly matches: MatchesService,
    private readonly catalog: CatalogService,
    private readonly products: ProductsService,
  ) {}

  async run(folder: string, options: SeedOptions = {}): Promise<SeedSummary | { mensaje: string }> {
    const tenantId = await this.principal();
    const paths = await this.xlsxIn(folder);
    if (paths.length === 0) return { mensaje: 'No hay ningún .xlsx en la carpeta: no hay competencia que cargar.' };
    const ctx = await this.owner(tenantId);
    return requestScope.run(ctx, async () => {
      const summary = await this.exclusive(() => this.load(ctx, paths));
      // Sin el turno: la espera puede ser larga.
      const aviso = options.waitForStore ? await this.waitForStore(ctx, options) : null;
      summary.nuevo.productosUnidos = await this.exclusive(() => this.linkOwnProducts(ctx));
      return aviso ? { ...summary, aviso } : summary;
    });
  }

  private async load(ctx: RequestCtx, paths: string[]): Promise<SeedSummary> {
    const { files, loaded, ignored } = await this.find(ctx, paths);
    const formats = FORMATS.filter((f) => files[f]);
    if (formats.length > 0) await this.assertRate(ctx);
    // Todos se comprueban antes de cargar el primero.
    const checks: ImportCheck[] = [];
    for (const format of formats) checks.push(await this.check(ctx, format, files[format]!));

    const nuevo: SeedSummary['nuevo'] = { ofertas: 0, precios: 0, competencias: 0, vendedoresRevolico: 0, modelos: 0, unionesConfirmadas: 0, productosUnidos: 0 };
    let ofertasActualizadas = 0;
    for (const [i, format] of formats.entries()) {
      const file = files[format]!;
      nuevo.vendedoresRevolico += await this.imports.registerPrivateSellers(ctx, checks[i].parsed, NOTE);
      const { pending } = await this.imports.check(ctx, file);
      if (!pending) continue;
      const { previewId } = await this.imports.preview(ctx, file);
      const done = await this.imports.commit(ctx, { previewId, createCompetitors: true });
      if (!done.complete) throw new SeedError(`${done.message ?? 'Carga incompleta'} (repite la orden)`);
      nuevo.ofertas += done.offersCreated;
      nuevo.precios += done.pricesAdded;
      nuevo.competencias += done.competitorsCreated;
      ofertasActualizadas += done.offersUpdated;
    }
    if (formats.length > 0) {
      nuevo.modelos = await this.createModels(ctx, checks.map((c) => c.parsed));
      await this.matches.suggestAll(ctx);
      nuevo.unionesConfirmadas = await this.matches.confirmExact(ctx, Object.values(IMPORT_CHANNELS).map((c) => c.baseUrl), MATCH_NOTE);
      await this.markLoaded(ctx, formats.map((format) => ({ format, hash: files[format]!.hash })));
    }
    return {
      archivos: { cargados: formats.length, yaCargados: loaded, ignorados: ignored }, nuevo, ofertasActualizadas,
      ofertasArchivadasSinTocar: checks.reduce((n, c) => n + c.archived, 0), total: await this.totals(ctx),
    };
  }

  /**
   * De una en una en toda la base: la segunda espera y encuentra los archivos ya cargados.
   * Con una conexión propia, porque la carga son muchas transacciones; si el proceso muere,
   * la base suelta el turno sola.
   */
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const turn = new Client({ connectionString: this.config.getOrThrow<string>('DATABASE_URL') });
    // Si se pierde esta conexión, cada escritura sigue protegida por su propia transacción.
    turn.on('error', () => undefined);
    await turn.connect();
    try {
      await turn.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', ['mercado:semilla']);
      return await fn();
    } finally {
      await turn.end().catch(() => undefined);
    }
  }

  /** Aviso si se agota la espera, o null. Solo cuentan las lecturas de la tienda configurada. */
  private async waitForStore(ctx: RequestCtx, { maxWaitMs = MAX_STORE_WAIT_MS, pollMs = STORE_POLL_MS }: SeedOptions): Promise<string | null> {
    const url = this.config.get<string>('TIODOMIN_BASE_URL')?.trim();
    if (!url) return null;
    let baseUrl: string;
    try {
      baseUrl = storeOrigin(url);
    } catch (err) {
      return `${(err as Error).message}: no se espera a la tienda`;
    }
    const until = Date.now() + maxWaitMs;
    for (let first = true; ; first = false) {
      const ready = await this.db.run(tenantOf(ctx), async (tx) => {
        const where = { connection: { baseUrl } };
        const running = await tx.storeSyncRun.count({ where: { ...where, status: 'EN_CURSO' } });
        return running === 0 && (await tx.storeSyncRun.count({ where: { ...where, status: 'COMPLETADA' } })) > 0;
      });
      if (ready) return null;
      if (Date.now() >= until) return 'La lectura de la tienda no ha terminado a tiempo: los productos que falten se unirán en el próximo arranque';
      if (first) this.logger.warn(`Competencia cargada. Esperando a la lectura de la tienda, ${Math.ceil(maxWaitMs / 60_000)} min como mucho`);
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }

  // ---------- Antes de empezar ----------
  private async principal(): Promise<string> {
    for (const id of await this.db.activeTenantIds()) {
      if (await this.db.run(id, (tx) => tx.tenant.findFirst({ where: { id, isPrincipal: true }, select: { id: true } }))) return id;
    }
    throw new SeedError('No hay empresa principal: ejecuta antes db:seed. No se ha escrito nada');
  }

  /** En nombre de quién se escribe: la persona dueña más antigua, activa. */
  private async owner(tenantId: string): Promise<RequestCtx> {
    const found = await this.db.run(tenantId, async (tx) => {
      const members = await tx.membership.findMany({ where: { status: 'ACTIVO', archivedAt: null, role: { tenantId: null, key: 'dueno' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { userId: true, roleId: true } });
      for (const m of members) {
        const [user] = await tx.$queryRaw<{ status: string; session_version: number }[]>`SELECT status::text AS status, session_version FROM public.auth_user_profile(${m.userId}::uuid)`;
        if (user?.status === 'ACTIVO') return { ...m, sessionVersion: user.session_version };
      }
      return null;
    });
    if (!found) throw new SeedError('La empresa principal no tiene persona dueña: créala con db:seed, SEED_OWNER_EMAIL y SEED_OWNER_PASSWORD. No se ha escrito nada');
    // Sin permisos ni cliente: aquí no hay ruta que los compruebe.
    return { ...found, tenantId, permissions: new Set(), client: undefined as unknown as RequestCtx['client'], ip: null };
  }

  private async assertRate(ctx: RequestCtx) {
    const rates = await this.db.run(tenantOf(ctx), async (tx) => {
      const use = await tx.tenantRateUsage.findFirst({ where: { usage: 'MERCADO', archivedAt: null, series: { archivedAt: null } }, select: { seriesId: true } });
      return use ? tx.exchangeRate.count({ where: { seriesId: use.seriesId, from: 'USD', to: 'CUP', archivedAt: null } }) : 0;
    });
    if (rates === 0) throw new SeedError('Falta la tasa de mercado (USD a CUP), y sin ella los precios quedarían sin USD para siempre: ejecuta antes db:seed. No se ha escrito nada');
  }

  /** Los dos Excel, por su contenido, menos los ya cargados. Lo demás de la carpeta se ignora. */
  private async find(ctx: RequestCtx, paths: string[]) {
    const marks = await this.db.run(tenantOf(ctx), (tx) => tx.auditEvent.findMany({ where: { entityType: SEED_FILE, action: SEED_FILE_ACTION }, select: { entityId: true, after: true } }));
    const done = new Set(marks.map((m) => m.entityId));
    const files: Partial<Record<MarketFormat, SeedFile>> = {};
    const loaded = new Set<string>();
    let ignored = 0;
    let unreadable = 0;
    for (const path of paths) {
      const buffer = await readFile(path);
      const hash = createHash('sha256').update(buffer).digest('hex');
      if (done.has(hash)) {
        if (loaded.has(hash)) ignored++;
        loaded.add(hash);
        continue;
      }
      let format: MarketFormat | null = null;
      try {
        ({ format } = await parseMarketXlsx(buffer));
      } catch (err) {
        if (!(err instanceof ImportFileError)) throw err;
        if (err.code !== 'IMPORT_UNKNOWN_FORMAT') unreadable++;
      }
      const known = format && files[format];
      if (!format || known?.hash === hash) ignored++;
      else if (known) throw new SeedError(`Hay dos Excel distintos de ${LABEL[format]} en la carpeta: deja solo uno. No se ha escrito nada`);
      else files[format] = { hash, originalname: basename(path), mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: buffer.length, buffer };
    }
    // La primera vez hacen falta los dos; después, el que falte ya está cargado.
    const before = new Set(marks.map((m) => (m.after as { formato?: string } | null)?.formato));
    const missing = FORMATS.filter((f) => !files[f] && !before.has(f));
    if (missing.length > 0) {
      const why = unreadable > 0 ? ` (${unreadable} archivos .xlsx no se pudieron leer)` : '';
      throw new SeedError(`No se encuentra en la carpeta el Excel de ${missing.map((f) => LABEL[f]).join(' ni el de ')}${why}. No se ha escrito nada`);
    }
    return { files, loaded: loaded.size, ignored };
  }

  private async markLoaded(ctx: RequestCtx, files: { format: MarketFormat; hash: string }[]) {
    const tenantId = tenantOf(ctx);
    await this.db.run(tenantId, (tx) =>
      this.audit.recordMany(files.map(({ format, hash }) => ({ tenantId, actorType: 'PERSON', actorId: ctx.userId, userId: ctx.userId, action: SEED_FILE_ACTION, entityType: SEED_FILE, entityId: hash, after: { formato: format, nota: NOTE } })), tx),
    );
  }

  /** Los .xlsx que caben en una importación, en orden. No sigue enlaces, así que no hay bucles. */
  private async xlsxIn(folder: string): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: string, depth: number) => {
      for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (entry.name.startsWith('.') || entry.name.startsWith('~$')) continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory() && depth < MAX_DEPTH) await walk(path, depth + 1);
        else if (entry.isFile() && /\.xlsx$/i.test(entry.name) && (await stat(path)).size <= MAX_IMPORT_BYTES) found.push(path);
      }
    };
    try {
      await walk(folder, 0);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new SeedError(`No se puede leer la carpeta de los Excel (${(err as NodeJS.ErrnoException).code ?? 'error'}). No se ha escrito nada`);
    }
    if (found.length > MAX_FILES) throw new SeedError(`La carpeta tiene más de ${MAX_FILES} archivos .xlsx: indica una más concreta. No se ha escrito nada`);
    return found;
  }

  private async check(ctx: RequestCtx, format: MarketFormat, file: UploadedXlsx): Promise<ImportCheck> {
    const check = await this.imports.check(ctx, file);
    if (check.fileErrors > 0) throw new SeedError(`El Excel de ${LABEL[format]} tiene ${check.fileErrors} filas con errores: súbelo en Importar precios para ver cuáles. No se ha escrito nada`);
    if (check.usdMissingFrom) throw new SeedError(`Falta la tasa de mercado del ${check.usdMissingFrom} o anterior: sin ella hay precios que quedarían sin USD para siempre. No se ha escrito nada`);
    return check;
  }

  // ---------- Modelos y uniones ----------
  /** Una escritura como la de una ruta: con su auditoría en la misma transacción. Si `fn` da null, no hizo nada. */
  private write(ctx: RequestCtx, action: string, entityType: string, fn: (tx: TenantTx) => Promise<unknown>): Promise<boolean> {
    const tenantId = tenantOf(ctx);
    return this.prisma.withTenant(tenantId, (tx) => {
      const draft: AuditDraft = {};
      return writeScope.run({ tenantId, tx, audit: draft }, async () => {
        if ((await fn(tx)) === null) return false;
        const after = { ...(draft.after as Prisma.InputJsonObject | null | undefined), nota: NOTE };
        await this.audit.record({ tenantId, actorType: 'PERSON', actorId: ctx.userId, userId: ctx.userId, action, entityType: draft.entityType ?? entityType, entityId: draft.entityId ?? tenantId, before: draft.before ?? null, after }, tx);
        return true;
      });
    });
  }

  private async createModels(ctx: RequestCtx, files: ParsedMarketFile[]): Promise<number> {
    const { known, categories } = await this.db.run(tenantOf(ctx), async (tx) => {
      // También los archivados: si alguien quitó un modelo, no vuelve.
      const masters = await tx.masterProduct.findMany({ select: { brand: true, model: true, aliases: true } });
      const byName = await this.imports.categories(tx);
      const rows = await tx.category.findMany({ where: { archivedAt: null }, select: { id: true, path: true, market: { select: { attributeSchema: true } } } });
      return {
        known: new Set(masters.flatMap((m) => [m.model, ...m.aliases].map((label) => modelKey(m.brand, label)))),
        categories: (m: CommonModel) => rows.find((c) => (m.path ? c.path === m.path : c.id === byName(m.category))),
      };
    });
    let created = 0;
    for (const m of commonModels(files.flatMap((f) => f.offers))) {
      const category = categories(m);
      if (!category || known.has(modelKey(m.brand, m.model))) continue;
      const admitted = Object.keys((category.market.attributeSchema as { properties?: object } | null)?.properties ?? {});
      const attributes = Object.fromEntries(Object.entries(m.measures).flatMap(([unit, value]) => {
        const name = ATTRIBUTE[unit as keyof Measures];
        return name && admitted.includes(name) ? [[name, value]] : [];
      }));
      try {
        await this.write(ctx, 'catalogo.maestro.crear', 'master_product', () => this.catalog.createMasterProduct(ctx, { categoryId: category.id, brand: m.brand, model: m.model, aliases: [], attributes }));
        created++;
      } catch (err) {
        // Alguien lo creó entretanto.
        if (!(err instanceof AppError && err.code === 'MASTER_EXISTS')) throw err;
      }
    }
    return created;
  }

  /** Une cada producto nuestro sin modelo al único modelo común que lleva su nombre. Uno que una persona separó no se vuelve a unir. */
  private async linkOwnProducts(ctx: RequestCtx): Promise<number> {
    const { loose, masters } = await this.db.run(tenantOf(ctx), async (tx) => {
      const products = await tx.tenantProduct.findMany({ where: { archivedAt: null, masterProductId: null }, orderBy: { id: 'asc' }, select: { id: true, name: true } });
      const events = await tx.auditEvent.findMany({ where: { entityType: 'tenant_product', entityId: { in: products.map((p) => p.id) } }, select: { entityId: true, before: true, after: true } });
      const master = (view: unknown) => (view as { master?: unknown } | null)?.master;
      const separated = new Set(events.filter((e) => master(e.before) && master(e.after) === null).map((e) => e.entityId));
      const rows = await tx.masterProduct.findMany({ where: { archivedAt: null }, select: { id: true, brand: true, model: true, aliases: true, attributes: true, category: { select: { market: { select: { key: true } } } } } });
      return { loose: products.filter((p) => !separated.has(p.id)), masters: rows.map(({ category, ...m }) => ({ ...m, market: category.market.key })) };
    });
    let linked = 0;
    for (const p of loose) {
      const master = soleModel(p.name, masters);
      if (!master) continue;
      const done = await this.write(ctx, 'catalogo.sku.editar', 'tenant_product', async (tx) => {
        // Con la fila bloqueada: una persona pudo unirlo o archivarlo entretanto.
        const free = await tx.$queryRaw<unknown[]>`SELECT 1 FROM tenant_product WHERE id = ${p.id}::uuid AND master_product_id IS NULL AND archived_at IS NULL FOR UPDATE`;
        return free.length > 0 ? this.products.update(ctx, p.id, { masterProductId: master.id }) : null;
      });
      if (done) linked++;
    }
    return linked;
  }

  private totals(ctx: RequestCtx): Promise<SeedSummary['total']> {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const live = { archivedAt: null };
      const confirmed = { some: { status: 'CONFIRMADO' as const } };
      return {
        ofertas: await tx.offer.count({ where: live }),
        precios: await tx.offerPriceHistory.count(),
        preciosSinUsd: await tx.offerPriceHistory.count({ where: { amountUsd: null } }),
        competencias: await tx.competitor.count({ where: live }),
        ofertasUnidas: await tx.offer.count({ where: { ...live, matches: confirmed } }),
        ofertasPorEmparejar: await tx.offer.count({ where: { ...live, itemType: 'PRODUCTO', NOT: { matches: confirmed } } }),
      };
    });
  }
}
