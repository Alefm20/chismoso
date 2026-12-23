// Lecturas de la tienda en la base: pedirlas, empezarlas, guardar lo leído y
// cerrarlas. Nunca llama a la tienda: eso es del trabajador, fuera de toda
// transacción. Cada método que escribe es una transacción corta.
import { Inject, Injectable } from '@nestjs/common';
import {
  Prisma,
  type StoreConnection,
  type StoreProduct,
  type StoreProductSnapshot,
  type StoreSyncRun,
} from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { Who } from '../../core/context/identity.js';
import { AppError, conflict, unprocessable } from '../../core/errors/app-error.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import {
  type ConvertResult,
  DEFAULT_TZ,
  ExchangeRateService,
  fromDay,
  toDay,
  todayIn,
} from '../fx/exchange-rate.service.js';
import type { StoreCatalogReading, StoreItem } from './store.gateway.js';
import { STORE_SETTINGS, type StoreSettings } from './store.settings.js';
import {
  dailyDue,
  mergePhoto,
  type Photo,
  photoOf,
  toColumn,
} from './store-snapshot.js';

const TASK_TYPE = 'store_sync';
const taskKey = (runId: string) => `${TASK_TYPE}:${runId}`;
/** El acto de separar: quien lo hizo no quiere que la lectura lo vuelva a unir. */
export const UNLINK_ACTION = 'tienda.separar';
export const LINK_ACTION = 'tienda.unir';

/** Una lectura en marcha: por quién se hace y a qué día pertenece su foto. */
export interface ActiveRun extends Who {
  id: string;
  connectionId: string;
  startedAt: Date;
  /** Día de Cuba en que empezó, aunque termine pasada la medianoche. */
  day: string;
}

export interface RunError {
  stage: string;
  code: string;
  message: string;
}

/** Otro proceso cerró esta lectura: ya no puede escribir nada. */
export class RunClosedError extends Error {}

export const NO_CONNECTION = '00000000-0000-0000-0000-000000000000';
const MAX_ERRORS = 50;
const MAX_AUDITED_LINKS = 200;
const DAY_AND_A_BIT_MS = 26 * 60 * 60 * 1000;

const READ_STATE = {
  COMPLETE: 'COMPLETA',
  PARTIAL: 'PARCIAL',
  NOT_CONFIGURED: 'SIN_CONFIGURAR',
} as const;

const runView = (run: StoreSyncRun, queued = false) => ({
  id: run.id,
  status: run.status,
  queued,
  startedAt: run.startedAt.toISOString(),
  endedAt: run.endedAt?.toISOString() ?? null,
  productsSeen: run.productsSeen,
  catalogState: run.catalogState,
  inventoryState: run.inventoryState,
  errors: run.errors as unknown as RunError[],
});

@Injectable()
export class StoreSyncService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly fx: ExchangeRateService,
    private readonly system: SystemSettingsService,
    @Inject(STORE_SETTINGS) private readonly settings: StoreSettings,
  ) {}

  // ---------- API ----------

  async status(tenantId: string) {
    const { currency, hasAccount, error } = this.settings;
    return this.db.run(tenantId, async (tx) => {
      // La dirección y sus errores son de la empresa que tiene la tienda.
      const isPrincipal = await this.isPrincipal(tx, tenantId);
      const connection = await this.connectionOf(tx);
      const configured = this.settings.origin !== null && (isPrincipal || connection !== null);
      const invalid = error !== null && isPrincipal;
      // Sin conexión no hay ninguna fila que cumpla este filtro.
      const where = { connectionId: connection?.id ?? NO_CONNECTION };
      const recent = await tx.storeSyncRun.findMany({ where, orderBy: { startedAt: 'desc' }, take: 2 });
      const open = recent.find((run) => run.status === 'EN_CURSO');
      const last = recent.find((run) => run.status !== 'EN_CURSO');
      const first = await tx.storeProductSnapshot.findFirst({ where: { storeProduct: where }, orderBy: { day: 'asc' }, select: { day: true } });
      return {
        state: invalid
          ? ('CONFIGURACION_INVALIDA' as const)
          : !configured
            ? ('SIN_CONFIGURAR' as const)
            : !connection || connection.status === 'SIN_CONFIGURAR'
              ? ('SIN_LEER' as const)
              : connection.status,
        configurationError: invalid ? error : null,
        /** Sin cuenta no hay existencias ni vendidos. */
        hasAccount: configured && hasAccount,
        currency: configured ? currency : null,
        lastSyncAt: connection?.lastSyncAt?.toISOString() ?? null,
        lastError: connection?.lastError ?? null,
        running: open ? runView(open, (await this.taskOf(tx, open.id))?.status === 'QUEUED') : null,
        lastRun: last ? runView(last) : null,
        historySince: first ? fromDay(first.day) : null,
        products: {
          total: await tx.storeProduct.count({ where }),
          unlinked: await tx.storeProduct.count({ where: { ...where, tenantProductId: null } }),
        },
      };
    });
  }

  /** Deja pedida una lectura; la hace el trabajador, normalmente en un minuto. */
  async request(who: Who) {
    if ((await this.system.get(who.tenantId)).killSwitch)
      throw conflict('KILL_SWITCH', 'La parada de emergencia está activa: quítala antes de leer la tienda');
    return this.db.run(who.tenantId, async (tx) => {
      const connection = await this.ensureConnection(tx, who.tenantId);
      if (!connection) throw unprocessable('STORE_NOT_CONFIGURED', 'La conexión con la tienda no está configurada');
      const run = await this.open(tx, who, connection.id, new Date());
      if (!run) throw new AppError(409, 'STORE_SYNC_RUNNING', 'Ya hay una lectura de la tienda en marcha');
      const view = runView(run, true);
      this.db.describe({ entityType: 'store_sync_run', entityId: run.id, before: null, after: { status: run.status } });
      return view;
    });
  }

  // ---------- Conexión ----------

  /** La de la tienda configurada; sin configuración, la última que se leyó. */
  connectionOf(tx: TenantTx): Promise<StoreConnection | null> {
    const { origin } = this.settings;
    return tx.storeConnection.findFirst({
      where: origin ? { baseUrl: origin } : {},
      orderBy: { lastSyncAt: { sort: 'desc', nulls: 'last' } },
    });
  }

  /**
   * La tienda del entorno es la de la empresa principal: solo ella se conecta
   * sola. Otra empresa la lee únicamente si ya tiene su conexión guardada.
   */
  private async ensureConnection(tx: TenantTx, tenantId: string): Promise<StoreConnection | null> {
    const { origin } = this.settings;
    if (!origin) return null;
    const found = await this.connectionOf(tx);
    if (found || !(await this.isPrincipal(tx, tenantId))) return found;
    await tx.storeConnection.createMany({ data: [{ tenantId, baseUrl: origin }], skipDuplicates: true });
    return this.connectionOf(tx);
  }

  private async isPrincipal(tx: TenantTx, tenantId: string): Promise<boolean> {
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { isPrincipal: true } });
    return tenant?.isPrincipal ?? false;
  }

  // ---------- Vida de una lectura ----------

  /** ¿Esta empresa lee la tienda? */
  isConnected(tenantId: string): Promise<boolean> {
    return this.db.run(tenantId, async (tx) => (await this.ensureConnection(tx, tenantId)) !== null);
  }

  /**
   * Null si ya hay una EN_CURSO: lo decide el índice único, sin provocar un error
   * que anularía la transacción. La tarea dice si ya empezó y quién la pidió.
   */
  private async open(tx: TenantTx, who: Who, connectionId: string, now: Date) {
    const [run] = await tx.storeSyncRun.createManyAndReturn({
      data: [{ tenantId: who.tenantId, connectionId, startedAt: now }],
      skipDuplicates: true,
    });
    if (!run) return null;
    await tx.backgroundTask.create({
      data: { type: TASK_TYPE, idempotencyKey: taskKey(run.id), executor: 'SYSTEM', userId: who.userId, maxAttempts: 1 },
    });
    return run;
  }

  private taskOf(tx: TenantTx, runId: string) {
    return tx.backgroundTask.findFirst({ where: { idempotencyKey: taskKey(runId) } });
  }

  /** Empieza la lectura pedida o, si toca, la diaria. Null si no hay nada que hacer. */
  async start(tenantId: string, now: Date): Promise<ActiveRun | null> {
    return this.db.run(tenantId, async (tx) => {
      const connection = await this.ensureConnection(tx, tenantId);
      if (!connection) return null;
      const connectionId = connection.id;
      let run = await tx.storeSyncRun.findFirst({ where: { connectionId, status: 'EN_CURSO' } });
      if (!run) {
        const past = await tx.storeSyncRun.findMany({
          where: { connectionId, startedAt: { gte: new Date(now.getTime() - DAY_AND_A_BIT_MS) } },
        });
        if (!dailyDue(past, now)) return null;
        run = await this.open(tx, { tenantId, userId: null }, connectionId, now);
        if (!run) return null;
      }
      const task = await this.taskOf(tx, run.id);
      // Solo uno la pasa de pedida a empezada, aunque haya dos trabajadores.
      const { count } = await tx.backgroundTask.updateMany({
        where: { idempotencyKey: taskKey(run.id), status: 'QUEUED' },
        data: { status: 'RUNNING', startedAt: now, attempts: { increment: 1 } },
      });
      if (!task || count === 0) return null;
      await tx.storeSyncRun.update({ where: { id: run.id }, data: { startedAt: now } });
      return { id: run.id, tenantId, connectionId, userId: task.userId, startedAt: now, day: todayIn(DEFAULT_TZ, now) };
    });
  }

  /**
   * Cierra las lecturas empezadas antes de `before` que nadie terminó. Las
   * pedidas y sin empezar se quedan: las hará el trabajador.
   */
  async closeInterrupted(tenantId: string, before: Date): Promise<void> {
    const lost = await this.db.run(tenantId, async (tx) => {
      const open = await tx.storeSyncRun.findMany({ where: { status: 'EN_CURSO', startedAt: { lt: before } } });
      const tasks = await tx.backgroundTask.findMany({ where: { idempotencyKey: { in: open.map((run) => taskKey(run.id)) } } });
      const byKey = new Map(tasks.map((task) => [task.idempotencyKey, task]));
      return open.flatMap((run) => {
        const task = byKey.get(taskKey(run.id));
        return task?.status === 'QUEUED' ? [] : [{ run, userId: task?.userId ?? null }];
      });
    });
    for (const { run, userId } of lost)
      await this.fail(
        { id: run.id, tenantId, userId, connectionId: run.connectionId, startedAt: run.startedAt, day: todayIn(DEFAULT_TZ, run.startedAt) },
        [{ stage: 'run', code: 'INTERRUPTED', message: 'la lectura se interrumpió antes de terminar' }],
      );
  }

  async fail(run: ActiveRun, errors: RunError[], reading?: StoreCatalogReading): Promise<void> {
    await this.db.run(run.tenantId, async (tx) => {
      const data = { status: 'FALLIDA' as const, ...readStates(reading), errors: capped(errors) };
      if (!(await this.close(tx, run, data))) return;
      const message = errors[0]?.message ?? 'la tienda no dio ningún producto';
      await tx.storeConnection.update({ where: { id: run.connectionId }, data: { status: 'CON_ERROR', lastError: message } });
      await tx.backgroundTask.updateMany({ where: { idempotencyKey: taskKey(run.id) }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
      await this.record(tx, run, 'tienda.leer.fallida', { errors: errors.map((e) => e.code).slice(0, MAX_ERRORS) });
    });
  }

  /** Lo que solo se puede hacer con todo guardado: ocultos, uniones y cierre. */
  async finish(run: ActiveRun, reading: StoreCatalogReading, errors: RunError[]): Promise<void> {
    await this.db.run(run.tenantId, async (tx) => {
      const endedAt = new Date();
      const data = { status: 'COMPLETADA' as const, endedAt, ...readStates(reading), productsSeen: reading.items.length, errors: capped(errors) };
      if (!(await this.close(tx, run, data))) throw new RunClosedError();
      const hidden = await this.markHidden(tx, run, reading);
      const linked = await this.linkBySku(tx, run);
      await tx.storeConnection.update({
        where: { id: run.connectionId },
        data: { status: 'CONECTADA', lastSyncAt: endedAt, lastError: errors[0]?.message ?? null },
      });
      await tx.backgroundTask.updateMany({ where: { idempotencyKey: taskKey(run.id) }, data: { status: 'COMPLETED', finishedAt: endedAt, progress: 100 } });
      await this.record(tx, run, 'tienda.leer.completada', {
        day: run.day,
        products: reading.items.length,
        ...readStates(reading),
        hidden,
        linkedCount: linked.length,
        linked: linked.slice(0, MAX_AUDITED_LINKS),
      });
    });
  }

  /** False si otro ya la cerró. */
  private async close(tx: TenantTx, run: ActiveRun, data: Prisma.StoreSyncRunUpdateManyMutationInput): Promise<boolean> {
    const { count } = await tx.storeSyncRun.updateMany({ where: { id: run.id, status: 'EN_CURSO' }, data: { endedAt: new Date(), ...data } });
    return count === 1;
  }

  private record(tx: TenantTx, run: ActiveRun, action: string, after: Prisma.InputJsonObject) {
    return this.audit.record(
      { tenantId: run.tenantId, userId: run.userId, actorType: 'SYSTEM', actorId: TASK_TYPE, action, entityType: 'store_sync_run', entityId: run.id, after },
      tx,
    );
  }

  // ---------- Guardar lo leído ----------

  /** Un lote de productos con su foto del día. */
  async saveBatch(run: ActiveRun, items: StoreItem[]): Promise<void> {
    await this.db.run(run.tenantId, async (tx) => {
      await this.assertOpen(tx, run);
      const products = await this.saveProducts(tx, run, items);
      await this.savePhotos(tx, run, items, products);
    });
  }

  /** Bloquea la lectura hasta el final del lote: nadie la cierra a medio guardar. */
  private async assertOpen(tx: TenantTx, run: ActiveRun): Promise<void> {
    const rows = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM store_sync_run WHERE id = ${run.id}::uuid AND status = 'EN_CURSO' FOR UPDATE`;
    if (rows.length === 0) throw new RunClosedError();
  }

  private async saveProducts(tx: TenantTx, run: ActiveRun, items: StoreItem[]): Promise<Map<string, StoreProduct>> {
    const { tenantId, connectionId, startedAt } = run;
    await tx.storeProduct.createMany({
      data: items.map((item) => ({
        tenantId, connectionId, externalId: item.externalId, ...describe(item), firstSeenAt: startedAt, lastSeenAt: startedAt,
      })),
      skipDuplicates: true,
    });
    const where = { connectionId, externalId: { in: items.map((item) => item.externalId) } };
    const stored = new Map((await tx.storeProduct.findMany({ where })).map((p) => [p.externalId, p]));
    for (const item of items) {
      const before = stored.get(item.externalId)!;
      const data = describe(item, before);
      if (differs(before, data)) await tx.storeProduct.update({ where: { id: before.id }, data });
    }
    await tx.storeProduct.updateMany({ where, data: { lastSeenAt: startedAt, hiddenAt: null } });
    return stored;
  }

  private async savePhotos(tx: TenantTx, run: ActiveRun, items: StoreItem[], products: Map<string, StoreProduct>): Promise<void> {
    const day = toDay(run.day);
    const ids = [...products.values()].map((p) => p.id);
    const today = new Map((await tx.storeProductSnapshot.findMany({ where: { storeProductId: { in: ids }, day } })).map((s) => [s.storeProductId, s]));
    const rates = new Map<string, Promise<ConvertResult | string>>();
    const created: Prisma.StoreProductSnapshotCreateManyInput[] = [];
    for (const item of items) {
      const storeProductId = products.get(item.externalId)!.id;
      const before = today.get(storeProductId);
      const next = photoOf(item);
      const photo = before ? mergePhoto(storedPhoto(before), next) : next;
      const { failure, ...usd } = await this.inUsd(tx, run.day, photo, rates);
      // Los dólares de antes valen si el precio es el mismo y ahora no hay tasa.
      const kept = failure && before?.rate && samePrices(storedPhoto(before), photo) ? usdOf(before) : null;
      const data = { ...photo, ...(kept ?? usd), warnings: failure && !kept ? [...photo.warnings, failure] : photo.warnings, syncRunId: run.id };
      if (before) await tx.storeProductSnapshot.update({ where: { id: before.id }, data });
      else created.push({ ...data, tenantId: run.tenantId, storeProductId, day });
    }
    await tx.storeProductSnapshot.createMany({ data: created });
  }

  /**
   * A dólares con la serie que la empresa usa para VENTAS: es lo que cobramos
   * nosotros, no lo que pagamos al importar ni lo que pide la competencia.
   */
  private async inUsd(tx: TenantTx, day: string, photo: Photo, rates: Map<string, Promise<ConvertResult | string>>) {
    let failure: string | null = null;
    let used: ConvertResult | null = null;
    const usd = async (amount: string | null): Promise<string | null> => {
      if (amount === null || photo.currency === null) return null;
      const key = `${photo.currency} ${amount}`;
      if (!rates.has(key)) rates.set(key, this.convert(tx, amount, photo.currency, day));
      const result = await rates.get(key)!;
      const value = typeof result === 'string' ? null : toColumn(result.amount);
      if (typeof result === 'string') failure = result;
      else if (value === null) failure = 'USD_OUT_OF_RANGE';
      else used = result;
      return value;
    };
    const amounts = {
      priceUsd: await usd(photo.price),
      salePriceUsd: await usd(photo.salePrice),
      priceFromUsd: await usd(photo.priceFrom),
      priceToUsd: await usd(photo.priceTo),
    };
    const rate = used as ConvertResult | null;
    return {
      ...amounts,
      rate: rate?.rate ?? null,
      rateDate: rate ? toDay(rate.rateDate) : null,
      rateSeries: rate?.seriesKey ?? null,
      failure: failure as string | null,
    };
  }

  /** El motivo, en vez del importe, si no hay con qué convertir. */
  private async convert(tx: TenantTx, amount: string, from: string, date: string): Promise<ConvertResult | string> {
    try {
      return await this.fx.convert({ amount, from, to: 'USD', date, usage: 'VENTAS' }, tx);
    } catch (error) {
      if (error instanceof AppError && error.code === 'FX_NO_RATE') return 'USD_NO_RATE';
      if (error instanceof AppError && error.code === 'FX_NO_SERIES') return 'USD_NO_SERIES';
      throw error;
    }
  }

  // ---------- Sku ----------

  /** De esos productos, los que siguen sin sku, los más nuevos primero. */
  async withoutSku(run: ActiveRun, externalIds: string[]): Promise<{ externalId: string; isNew: boolean }[]> {
    const rows = await this.db.run(run.tenantId, (tx) =>
      tx.storeProduct.findMany({
        where: { connectionId: run.connectionId, sku: null, externalId: { in: externalIds } },
        select: { externalId: true, firstSeenAt: true },
        orderBy: [{ firstSeenAt: 'desc' }, { externalId: 'asc' }],
      }),
    );
    return rows.map((p) => ({ externalId: p.externalId, isNew: p.firstSeenAt.getTime() === run.startedAt.getTime() }));
  }

  async saveSkus(run: ActiveRun, skus: Map<string, string>): Promise<void> {
    if (skus.size === 0) return;
    await this.db.run(run.tenantId, async (tx) => {
      await this.assertOpen(tx, run);
      for (const [externalId, sku] of skus)
        await tx.storeProduct.updateMany({ where: { connectionId: run.connectionId, externalId }, data: { sku: clean(sku) } });
    });
  }

  // ---------- Al terminar ----------

  /**
   * Oculto es un dato de la tienda, también en una lectura parcial. Lo que deja
   * de estarlo sin volver a verse solo se sabe con el catálogo completo. Nunca un
   * combo: `hiddenSlugs` es solo de productos y el slug puede repetirse.
   */
  private async markHidden(tx: TenantTx, run: ActiveRun, reading: StoreCatalogReading): Promise<number> {
    const slugs = new Set(reading.hiddenSlugs);
    const unseen = await tx.storeProduct.findMany({
      where: { connectionId: run.connectionId, externalId: { startsWith: 'product:' }, lastSeenAt: { lt: run.startedAt } },
      select: { id: true, slug: true, hiddenAt: true },
    });
    const isHidden = (p: { slug: string | null }) => p.slug !== null && slugs.has(p.slug);
    const hide = unseen.filter((p) => !p.hiddenAt && isHidden(p)).map((p) => p.id);
    const gone = reading.catalog === 'COMPLETE' ? unseen.filter((p) => p.hiddenAt && !isHidden(p)).map((p) => p.id) : [];
    if (hide.length > 0) await tx.storeProduct.updateMany({ where: { id: { in: hide } }, data: { hiddenAt: run.startedAt } });
    if (gone.length > 0) await tx.storeProduct.updateMany({ where: { id: { in: gone } }, data: { hiddenAt: null } });
    return hide.length;
  }

  /**
   * Une por sku lo que aún no está unido. Un sku es el mismo aunque cambien sus
   * mayúsculas, como en el catálogo. Si está repetido, en la tienda o en el
   * catálogo, o si una persona lo separó, no se decide solo. Nunca toca una unión
   * que ya existe.
   */
  private linkBySku(tx: TenantTx, run: ActiveRun) {
    return tx.$queryRaw<{ storeProductId: string; productId: string }[]>`
      WITH shop AS (
        SELECT upper(sku) AS sku, min(id::text) AS id FROM store_product
         WHERE connection_id = ${run.connectionId}::uuid AND sku IS NOT NULL
         GROUP BY upper(sku) HAVING count(*) = 1
      ), ours AS (
        SELECT upper(sku) AS sku, min(id::text) AS id FROM tenant_product
         WHERE archived_at IS NULL
         GROUP BY upper(sku) HAVING count(*) = 1
      )
      UPDATE store_product s
         SET tenant_product_id = ours.id::uuid, updated_at = timezone('UTC', now())
        FROM shop JOIN ours ON ours.sku = shop.sku
       WHERE s.id = shop.id::uuid AND s.tenant_product_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM audit_event e
            WHERE e.tenant_id = s.tenant_id AND e."entityType" = 'store_product'
              AND e."entityId" = shop.id AND e.action = ${UNLINK_ACTION})
      RETURNING s.id AS "storeProductId", s.tenant_product_id AS "productId"`;
  }
}

const readStates = (reading?: StoreCatalogReading) =>
  reading ? { catalogState: READ_STATE[reading.catalog], inventoryState: READ_STATE[reading.inventory] } : {};

const capped = (errors: RunError[]) =>
  errors.slice(0, MAX_ERRORS).map(({ stage, code, message }) => ({ stage, code, message }));

/** Postgres no admite el carácter nulo, y los demás de control no se ven. */
const clean = (text: string) => text.replace(/\p{Cc}/gu, '').trim();

/** Los datos del producto; lo que esta vez no vino se queda como estaba. */
function describe(item: StoreItem, before?: StoreProduct) {
  const text = (value: string | null, known: string | null | undefined) => (value && clean(value)) || (known ?? null);
  const read = item.categories.map(clean).filter(Boolean);
  const categories = read.length > 0 ? read : (before?.categories ?? []);
  return {
    name: clean(item.name) || (before?.name ?? item.externalId),
    slug: text(item.slug, before?.slug),
    sku: text(item.sku, before?.sku),
    brand: text(item.brand, before?.brand),
    category: categories[0] ?? null,
    categories,
    hasVariants: item.hasVariants ?? before?.hasVariants ?? null,
  };
}

const differs = (before: StoreProduct, data: ReturnType<typeof describe>) =>
  (Object.keys(data) as (keyof typeof data)[]).some((key) => JSON.stringify(before[key]) !== JSON.stringify(data[key]));

const text = (value: Prisma.Decimal | null) => value?.toFixed(4) ?? null;

function storedPhoto(row: StoreProductSnapshot): Photo {
  return {
    currency: row.currency,
    price: text(row.price),
    salePrice: text(row.salePrice),
    priceFrom: text(row.priceFrom),
    priceTo: text(row.priceTo),
    available: row.available,
    stock: text(row.stock),
    sold: text(row.sold),
    warnings: row.warnings.filter((warning) => !warning.startsWith('USD_')),
  };
}

const samePrices = (a: Photo, b: Photo) =>
  (['currency', 'price', 'salePrice', 'priceFrom', 'priceTo'] as const).every((key) => a[key] === b[key]);

const usdOf = ({ priceUsd, salePriceUsd, priceFromUsd, priceToUsd, rate, rateDate, rateSeries }: StoreProductSnapshot) => ({
  priceUsd, salePriceUsd, priceFromUsd, priceToUsd, rate, rateDate, rateSeries,
});
