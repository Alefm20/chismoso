import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { StoreCatalogReading, StoreGateway } from './store.gateway.js';
import { STORE_GATEWAY, STORE_SETTINGS, type StoreSettings } from './store.settings.js';
import { type ActiveRun, RunClosedError, type RunError, StoreSyncService } from './store-sync.service.js';
import { StoreReadError } from './tiodomin.client.js';

/** Cada lote es una transacción, y se cortan a los cinco segundos: con margen. */
const BATCH = 25;
/** Fichas que se piden por lectura para saber el sku: unos tres o cuatro minutos. */
const MAX_SKU_DETAILS = 200;
/** El conector para a los treinta minutos: pasada una hora, nadie la está haciendo. */
const LOST_MS = 60 * 60 * 1000;
const NAME = 'store_sync';

/** La lectura se cortó a propósito: por la parada de emergencia o al cerrar. */
class StoppedError extends Error {}

/**
 * Solo en el proceso trabajador. Lee la tienda sin ninguna transacción abierta y
 * después guarda por lotes. Una empresa detrás de otra: comparten el cliente.
 */
@Injectable()
export class StoreSyncWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(StoreSyncWorker.name);
  /** Cada cuánto mira, mientras lee, si se activó la parada de emergencia. */
  watchMs = 5000;
  private busy: Promise<void> | null = null;
  private readonly closing = new AbortController();

  constructor(
    private readonly sync: StoreSyncService,
    private readonly db: TenantDb,
    private readonly system: SystemSettingsService,
    private readonly notifications: NotificationsService,
    @Inject(STORE_GATEWAY) private readonly gateway: StoreGateway | null,
    @Inject(STORE_SETTINGS) private readonly settings: StoreSettings,
  ) {}

  async onApplicationBootstrap() {
    if (this.settings.error) this.logger.warn(`tienda sin conexión: ${this.settings.error}`);
    await this.recover();
  }

  async onModuleDestroy() {
    this.closing.abort();
    await this.busy;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async schedule() {
    if (this.busy) return;
    this.busy = this.tick();
    try {
      await this.busy;
    } finally {
      this.busy = null;
    }
  }

  /** Al arrancar: lo que estaba leyéndose era de un proceso que ya no existe. */
  async recover(now = new Date()) {
    await this.eachTenant((tenantId) => this.sync.closeInterrupted(tenantId, now));
  }

  async tick(now = new Date()): Promise<void> {
    const { gateway } = this;
    if (!gateway) return;
    await this.eachTenant(async (tenantId) => {
      if (this.closing.signal.aborted || !(await this.sync.isConnected(tenantId))) return;
      await this.sync.closeInterrupted(tenantId, new Date(now.getTime() - LOST_MS));
      if (await this.system.pausedByKillSwitch(tenantId, NAME)) return;
      const run = await this.sync.start(tenantId, now);
      if (run) await this.execute(gateway, run);
    });
  }

  /** El fallo de una empresa no detiene a las demás. */
  private async eachTenant(fn: (tenantId: string) => Promise<void>) {
    let tenantIds: string[] = [];
    try {
      tenantIds = await this.db.activeTenantIds();
    } catch (err) {
      this.logger.error(`tienda: ${(err as Error).message}`);
    }
    for (const tenantId of tenantIds) {
      try {
        await fn(tenantId);
      } catch (err) {
        this.logger.error(`tienda de la empresa ${tenantId}: ${(err as Error).message}`);
      }
    }
  }

  private async execute(gateway: StoreGateway, run: ActiveRun) {
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, this.closing.signal]);
    const watch = setInterval(() => {
      this.system.pausedByKillSwitch(run.tenantId, NAME).then(
        (paused) => paused && stop.abort(),
        () => undefined,
      );
    }, this.watchMs);
    let reading: StoreCatalogReading | undefined;
    try {
      reading = await gateway.readCatalog({ signal });
      this.assertGoing(signal);
      if (reading.items.length === 0) return await this.failed(run, reading.issues, reading);
      for (let i = 0; i < reading.items.length; i += BATCH) {
        this.assertGoing(signal);
        await this.sync.saveBatch(run, reading.items.slice(i, i + BATCH));
      }
      const skuErrors = await this.completeSkus(gateway, run, reading, signal);
      this.assertGoing(signal);
      await this.sync.finish(run, reading, [...reading.issues, ...skuErrors]);
    } catch (err) {
      if (err instanceof RunClosedError) {
        this.logger.warn(`lectura ${run.id}: otro proceso la dio por perdida`);
      } else if (err instanceof StoppedError) {
        const message = stop.signal.aborted ? 'detenida por la parada de emergencia' : 'detenida al cerrar el trabajador';
        await this.sync.fail(run, [{ stage: 'run', code: 'STOPPED', message }], reading);
      } else {
        // El detalle, solo al registro: la respuesta la ve toda la empresa.
        this.logger.error(`lectura ${run.id}: ${(err as Error).message}`);
        await this.failed(run, [{ stage: 'run', code: 'INTERNAL', message: 'error interno al leer o guardar la tienda' }], reading);
      }
    } finally {
      clearInterval(watch);
    }
  }

  private assertGoing(signal: AbortSignal) {
    if (signal.aborted) throw new StoppedError();
  }

  private async failed(run: ActiveRun, errors: RunError[], reading?: StoreCatalogReading) {
    await this.sync.fail(run, errors, reading);
    await this.notifications.notify(
      { tenantId: run.tenantId, userId: run.userId },
      {
        kind: 'RUN_FAILED',
        severity: 'WARNING',
        title: 'No se pudo leer la tienda',
        body: errors[0]?.message,
        link: '/settings/tiodomin',
        entityType: 'store_sync_run',
        entityId: run.id,
        // Uno al día, no uno por intento.
        dedupeKey: `${NAME}:${run.day}:${run.userId ?? 'empresa'}`,
      },
    );
  }

  /**
   * Sin cuenta, la lista no trae el sku y hay que pedir la ficha. Primero los
   * productos nuevos; con el resto se sigue cada día donde toque, para que los que
   * no tienen sku no tapen siempre a los mismos. Un fallo aquí no estropea la foto.
   */
  private async completeSkus(gateway: StoreGateway, run: ActiveRun, reading: StoreCatalogReading, signal: AbortSignal): Promise<RunError[]> {
    const slugs = new Map(reading.items.flatMap((i) => (i.kind === 'product' && !i.sku && i.slug ? [[i.externalId, i.slug] as const] : [])));
    if (slugs.size === 0) return [];
    const missing = await this.sync.withoutSku(run, [...slugs.keys()]);
    const fresh = missing.filter((p) => p.isNew);
    const rest = missing.filter((p) => !p.isNew);
    const turn = rest.length > 0 ? (Math.floor(run.startedAt.getTime() / 86_400_000) * MAX_SKU_DETAILS) % rest.length : 0;
    const pending = [...fresh, ...rest.slice(turn), ...rest.slice(0, turn)].slice(0, MAX_SKU_DETAILS);
    const skus = new Map<string, string>();
    const errors: RunError[] = [];
    for (const { externalId } of pending) {
      this.assertGoing(signal);
      try {
        const detail = await gateway.readProduct(slugs.get(externalId)!, { signal });
        if (detail?.externalId === externalId && detail.sku) skus.set(externalId, detail.sku);
      } catch (err) {
        if (!(err instanceof StoreReadError)) throw err;
        if (err.code === 'CANCELLED') throw new StoppedError();
        errors.push({ stage: 'sku', code: err.code, message: `no se pudieron leer todos los sku: ${err.message}` });
        // Una ficha ilegible se salta; con otro fallo no se insiste.
        if (err.code !== 'INVALID_RESPONSE') break;
      }
    }
    await this.sync.saveSkus(run, skus);
    return errors;
  }
}
