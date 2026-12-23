// Ejecuciones: pedirlas, cancelarlas, cerrarlas y enseñarlas. Todo lo que cierra una
// ejecución pasa por `close`: estado, tarea, salud del canal, aviso y evento van en la
// misma transacción, así que o consta todo o no consta nada.
import { Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { Who } from '../../core/context/identity.js';
import { conflict, notFound } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { DEFAULT_TZ, fromDay, todayIn } from '../fx/exchange-rate.service.js';
import { raiseNotice } from '../notifications/grouped-notice.js';
import { priceNotices } from '../notifications/market-notices.js';
import { absenceCheck, BASELINE_RUNS, type Health, healthOf } from './channel-health.js';
import type { RunsQuerySchema } from './collection.schemas.js';
import { PersistItems, type SavedItems } from './persist-items.js';
import { parseWebUrl, siteKey } from './recipe/site-url.js';
import { errorName, publicErrors, runError, type RunErrorCode, type StoredError, withRetry } from './run-errors.js';
import type { RecipeReading } from './run-result.schema.js';
import { type ActiveRun, lockRun, TASK_TYPE, taskKey } from './run-state.js';
import { READABLE, READY } from './strategies.service.js';

/** Evento de auditoría con el que termina toda ejecución, acabe como acabe. */
export const FINISHED_ACTION = 'collection.finished';
/** Un canal que se leía bien pasa a ROTO. Lo que se propone después: authoring/repair.service.ts. */
export const BROKEN_ACTION = 'channel.broken';
const DAY_AND_A_BIT_MS = 26 * 3_600_000;

type Closing = {
  status: 'COMPLETADA' | 'FALLIDA' | 'CANCELADA';
  errors: StoredError[];
  /** Sin ella, la del canal no cambia: el fallo no es de la tienda. */
  health?: Health | null;
  counts?: { pagesVisited: number; itemsExtracted: number; itemsWithoutPrice: number };
  stats?: Prisma.InputJsonObject;
};
type Closable = Pick<ActiveRun, 'id' | 'tenantId' | 'userId' | 'channelId'>;

export const runInclude = { channel: { select: { id: true, name: true } }, strategy: { select: { version: true } } } satisfies Prisma.ScrapeRunInclude;
export type RunRow = Prisma.ScrapeRunGetPayload<{ include: typeof runInclude }>;

export function runView(run: RunRow, queued: boolean) {
  const stats = run.stats as { stopReason?: string; complete?: boolean; health?: Health | null; newOffers?: number; priceChanges?: number; absences?: { counted: boolean; reason: string | null; absent: number; retired: number } };
  return {
    id: run.id,
    channel: run.channel,
    status: run.status,
    /** Pedida y todavía sin empezar. */
    queued,
    scheduledFor: run.scheduledFor ? fromDay(run.scheduledFor) : null,
    requestedBy: run.userId,
    startedAt: run.startedAt.toISOString(),
    endedAt: run.endedAt?.toISOString() ?? null,
    recipeVersion: run.strategy?.version ?? null,
    pagesVisited: run.pagesVisited,
    itemsExtracted: run.itemsExtracted,
    itemsWithoutPrice: run.itemsWithoutPrice,
    summary: stats.stopReason
      ? {
          stopReason: stats.stopReason, complete: stats.complete ?? false, health: stats.health ?? null, newOffers: stats.newOffers ?? 0,
          priceChanges: stats.priceChanges ?? 0, absences: stats.absences ?? { counted: false, reason: null, absent: 0, retired: 0 },
        }
      : null,
    errors: run.errors as unknown as StoredError[],
  };
}

export const siteOf = (baseUrl: string) => {
  const url = parseWebUrl(baseUrl);
  return url ? siteKey(url) : baseUrl;
};

/** Sitios que han bloqueado hoy a la empresa de `tx`: no se vuelve a probar hasta mañana. */
export async function blockedSites(tx: TenantTx, now: Date): Promise<string[]> {
  const runs = await tx.scrapeRun.findMany({
    where: { startedAt: { gte: new Date(now.getTime() - DAY_AND_A_BIT_MS) }, stats: { path: ['stopReason'], equals: 'BLOCKED' } },
    select: { startedAt: true, channel: { select: { baseUrl: true } } },
  });
  const today = todayIn(DEFAULT_TZ, now);
  return runs.filter((r) => todayIn(DEFAULT_TZ, r.startedAt) === today).map((r) => siteOf(r.channel.baseUrl));
}

@Injectable()
export class RunsService {
  private readonly logger = new Logger(RunsService.name);

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly system: SystemSettingsService,
    private readonly persist: PersistItems,
  ) {}

  // ---------- API ----------

  async list(tenantId: string, q: z.infer<typeof RunsQuerySchema>) {
    const where: Prisma.ScrapeRunWhereInput = { ...(q.channel ? { channelId: q.channel } : {}), ...(q.status ? { status: q.status } : {}) };
    return this.db.run(tenantId, async (tx) => {
      const rows = await tx.scrapeRun.findMany({ where, include: runInclude, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize });
      const queued = await this.queued(tx, rows);
      return { items: rows.map((r) => runView(r, queued.has(r.id))), total: await tx.scrapeRun.count({ where }), page: q.page, pageSize: q.pageSize };
    });
  }

  async get(tenantId: string, id: string) {
    assertUuid(id);
    return this.db.run(tenantId, async (tx) => {
      const run = await this.find(tx, id);
      return runView(run, (await this.queued(tx, [run])).has(run.id));
    });
  }

  /** Deja pedida una lectura; la empieza el trabajador, normalmente en un minuto. */
  async request(who: Who, channelId: string, now = new Date()) {
    assertUuid(channelId);
    return this.db.run(who.tenantId, async (tx) => {
      const channel = await tx.sourceChannel.findFirst({ where: { id: channelId, archivedAt: null } });
      if (!channel) throw notFound('Canal no encontrado');
      if ((await this.system.get(who.tenantId)).killSwitch) throw conflict('KILL_SWITCH', 'La parada de emergencia está activa: quítala antes de leer');
      if (!(await tx.sourceChannel.findFirst({ where: { id: channelId, ...READY }, select: { id: true } }))) {
        throw conflict('CHANNEL_NOT_READY', 'El canal no puede leerse: está parado o no tiene una receta aprobada y activa');
      }
      if ((await blockedSites(tx, now)).includes(siteOf(channel.baseUrl))) throw conflict('SITE_BLOCKED_TODAY', 'El sitio ya bloqueó una lectura hoy: prueba mañana');
      const [id] = await this.open(tx, who, [channelId], now);
      if (!id) throw conflict('RUN_IN_PROGRESS', 'Ya hay una lectura de este canal en marcha');
      const view = runView(await this.find(tx, id), true);
      this.db.describe({ entityType: 'scrape_run', entityId: id, before: null, after: { status: view.status, channelId } });
      return view;
    });
  }

  /** La cierra al momento; el trabajador que la lleve lo ve en unos segundos y para. */
  async cancel(who: Who, id: string) {
    assertUuid(id);
    return this.db.run(who.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM scrape_run WHERE id = ${id}::uuid FOR UPDATE`;
      const run = await this.find(tx, id);
      if (run.status !== 'EN_CURSO') throw conflict('RUN_FINISHED', 'Esa lectura ya terminó');
      await this.close(tx, { id, tenantId: who.tenantId, userId: run.userId, channelId: run.channelId }, { status: 'CANCELADA', errors: [runError('CANCELLED')] });
      this.db.describe({ entityType: 'scrape_run', entityId: id, before: { status: 'EN_CURSO' }, after: { status: 'CANCELADA' } });
      return runView(await this.find(tx, id), false);
    });
  }

  /** Cierra como cancelada la lectura abierta de un canal, si la hay, esté en cola o leyendo. */
  async cancelOpen(tx: TenantTx, tenantId: string, channelId: string): Promise<void> {
    const open = await tx.$queryRaw<{ id: string; user_id: string | null }[]>`
      SELECT id, user_id FROM scrape_run WHERE channel_id = ${channelId}::uuid AND status = 'EN_CURSO' ORDER BY id FOR UPDATE`;
    for (const run of open) await this.close(tx, { id: run.id, tenantId, userId: run.user_id, channelId }, { status: 'CANCELADA', errors: [runError('CANCELLED')] });
  }

  private async find(tx: TenantTx, id: string): Promise<RunRow> {
    const run = await tx.scrapeRun.findFirst({ where: { id }, include: runInclude });
    if (!run) throw notFound('Ejecución no encontrada');
    return run;
  }

  /** Las que aún no ha empezado nadie. */
  private async queued(tx: TenantTx, runs: { id: string; status: string }[]): Promise<Set<string>> {
    const open = runs.filter((r) => r.status === 'EN_CURSO');
    if (open.length === 0) return new Set();
    const tasks = await tx.backgroundTask.findMany({ where: { idempotencyKey: { in: open.map((r) => taskKey(r.id)) }, status: 'QUEUED' }, select: { idempotencyKey: true } });
    const keys = new Set(tasks.map((t) => t.idempotencyKey));
    return new Set(open.filter((r) => keys.has(taskKey(r.id))).map((r) => r.id));
  }

  // ---------- Vida de una ejecución ----------

  /**
   * Pone en cola una lectura por canal. Donde ya hay una en curso, o la de ese día, no
   * hace nada: lo deciden los índices únicos, sin un error que anule la transacción.
   */
  async open(tx: TenantTx, who: Who, channelIds: string[], now: Date, scheduledFor: Date | null = null): Promise<string[]> {
    const runs = await tx.scrapeRun.createManyAndReturn({
      data: channelIds.map((channelId) => ({ tenantId: who.tenantId, channelId, userId: who.userId, startedAt: now, scheduledFor })),
      skipDuplicates: true,
      select: { id: true },
    });
    await tx.backgroundTask.createMany({
      data: runs.map(({ id }) => ({ tenantId: who.tenantId, type: TASK_TYPE, idempotencyKey: taskKey(id), executor: 'SYSTEM' as const, userId: who.userId })),
    });
    return runs.map((r) => r.id);
  }

  /** Cierra una lectura que llegó a dar resultado, entero o a medias. */
  async finish(run: ActiveRun, reading: RecipeReading, saved: SavedItems): Promise<void> {
    const { stats } = reading;
    const found = reading.items.length;
    const done = found > 0 && (stats.stopReason === 'COMPLETED' || stats.stopReason === 'MAX_PAGES' || stats.stopReason === 'MAX_MINUTES');
    await withRetry(() =>
      this.db.run(run.tenantId, async (tx) => {
        await lockRun(tx, run);
        const previous = await this.previousCounts(tx, run);
        const health = healthOf({ found, previous, withoutPrice: saved.withoutPrice, stopReason: stats.stopReason });
        const reason = absenceCheck({
          found, previous, complete: done && stats.complete && !saved.unknown, offSite: reading.skipped.some((s) => s.reason === 'OFF_SITE'),
        });
        const absences = reason ? { absent: 0, retired: 0 } : await this.persist.countAbsences(tx, run, saved);
        await this.close(tx, run, {
          status: done ? 'COMPLETADA' : 'FALLIDA',
          errors: publicErrors(reading.errors, run.baseUrl),
          health,
          counts: { pagesVisited: stats.pagesRead, itemsExtracted: found, itemsWithoutPrice: saved.withoutPrice },
          stats: {
            stopReason: stats.stopReason, complete: stats.complete, health, itemsWithErrors: stats.itemsWithErrors, duplicates: stats.duplicates, skipped: reading.skipped.length,
            newOffers: await tx.rawItem.count({ where: { runId: run.id, payload: { path: ['new'], equals: true } } }),
            priceChanges: await tx.offerPriceHistory.count({ where: { runId: run.id } }),
            absences: { counted: reason === null, reason, ...absences },
          },
        });
      }),
    );
    // La lectura ya consta: si el aviso falla, no se pierde.
    try {
      await this.db.run(run.tenantId, (tx) => priceNotices(tx, run.tenantId, run.id));
    } catch (err) {
      this.logger.error(`avisos de precio de la lectura ${run.id}: ${errorName(err)}`);
    }
  }

  /** Cierra una lectura que no dio nada. `broken`: por algo de la tienda o de su receta. */
  async fail(run: ActiveRun, code: RunErrorCode, { broken = false, cancelled = false } = {}): Promise<void> {
    await withRetry(() =>
      this.db.run(run.tenantId, async (tx) => {
        await lockRun(tx, run);
        await this.close(tx, run, { status: cancelled ? 'CANCELADA' : 'FALLIDA', errors: [runError(code)], ...(broken ? { health: 'ROTO', stats: { stopReason: code, complete: false, health: 'ROTO' } } : {}) });
      }),
    );
  }

  /** Una lectura de otro día, o sin más intentos, que nadie terminó. */
  closeLost(tx: TenantTx, run: Closable): Promise<void> {
    return this.close(tx, run, { status: 'FALLIDA', errors: [runError('INTERRUPTED')] });
  }

  /** Productos de las últimas lecturas correctas con la misma receta. Una que dejó el canal ROTO no es referencia. */
  private async previousCounts(tx: TenantTx, run: ActiveRun): Promise<number[]> {
    const rows = await tx.scrapeRun.findMany({
      where: { channelId: run.channelId, strategyId: run.strategyId, status: 'COMPLETADA', itemsExtracted: { gt: 0 } },
      orderBy: { startedAt: 'desc' },
      take: BASELINE_RUNS * 5,
      select: { itemsExtracted: true, stats: true },
    });
    return rows.filter((r) => (r.stats as { health?: string }).health !== 'ROTO').slice(0, BASELINE_RUNS).map((r) => r.itemsExtracted);
  }

  /** Quien llama tiene bloqueada la ejecución y ha comprobado que sigue en curso. */
  private async close(tx: TenantTx, run: Closable, end: Closing): Promise<void> {
    const endedAt = new Date();
    await tx.scrapeRun.update({ where: { id: run.id }, data: { status: end.status, endedAt, errors: end.errors, ...end.counts, ...(end.stats ? { stats: end.stats } : {}) } });
    const failed = end.status !== 'COMPLETADA';
    await tx.backgroundTask.updateMany({
      where: { idempotencyKey: taskKey(run.id) },
      data: { status: end.status === 'CANCELADA' ? 'CANCELLED' : failed ? 'FAILED' : 'COMPLETED', finishedAt: endedAt, error: failed ? (end.errors[0]?.message ?? null) : null },
    });
    if (end.health) await this.saveHealth(tx, run, end.health, end);
    else if (end.status === 'FALLIDA') await this.warnFailure(tx, run, end.errors[0]);
    await this.audit.record(
      {
        tenantId: run.tenantId, userId: run.userId, actorType: 'SYSTEM', actorId: TASK_TYPE, action: FINISHED_ACTION, entityType: 'scrape_run', entityId: run.id,
        after: { channelId: run.channelId, status: end.status, codes: [...new Set(end.errors.map((e) => e.code))], ...end.counts, ...end.stats },
      },
      tx,
    );
  }

  private async saveHealth(tx: TenantTx, run: Closable, health: Health, end: Closing) {
    const [before] = await tx.$queryRaw<{ name: string; health: Health | null; competitor_id: string | null }[]>`
      SELECT name, health::text AS health, competitor_id FROM source_channel WHERE id = ${run.channelId}::uuid FOR UPDATE`;
    if (!before) return;
    await tx.sourceChannel.update({ where: { id: run.channelId }, data: { health } });
    // Si alguien lo pausó mientras tanto, se queda pausado.
    await tx.sourceChannel.updateMany({ where: { id: run.channelId, ...READABLE }, data: { status: health === 'ROTO' ? 'CON_ERROR' : 'ACTIVO' } });
    await this.refreshCompetitorHealth(tx, before.competitor_id);
    if (health !== 'ROTO' || before.health === 'ROTO') return;
    await this.audit.record(
      {
        tenantId: run.tenantId, userId: run.userId, actorType: 'SYSTEM', actorId: TASK_TYPE, action: BROKEN_ACTION, entityType: 'source_channel', entityId: run.channelId,
        after: { runId: run.id, codes: [...new Set(end.errors.map((e) => e.code))] },
      },
      tx,
    );
    const found = end.counts?.itemsExtracted ?? 0;
    const why = end.errors.find((e) => ['ROBOTS', 'BLOCKED'].includes(e.code)) ?? (found > 0 ? undefined : end.errors[0]);
    await this.notice(tx, run, {
      kind: 'CHANNEL_BROKEN',
      title: `La lectura de «${before.name}» ha dejado de funcionar`,
      body: `${why?.message ?? (found > 0 ? `Solo se leyeron ${found} productos, menos de la mitad de lo habitual` : 'No se leyó ningún producto')}. Las ofertas guardadas no se han dado por agotadas.`,
      groupKey: `channel-broken:${run.channelId}`,
    });
  }

  /** La de una competencia es la peor de sus canales en uso; sin ninguno leído, no tiene. */
  async refreshCompetitorHealth(tx: TenantTx, competitorId: string | null): Promise<void> {
    if (!competitorId) return;
    const channels = await tx.sourceChannel.findMany({ where: { competitorId, archivedAt: null, health: { not: null } }, select: { health: true } });
    const worst = (['ROTO', 'DEGRADADO', 'OK'] as const).find((h) => channels.some((c) => c.health === h));
    await tx.competitor.updateMany({ where: { id: competitorId }, data: { health: worst ?? null } });
  }

  /** Un fallo nuestro no cambia la salud del canal, pero alguien tiene que saberlo. */
  private async warnFailure(tx: TenantTx, run: Closable, error: StoredError | undefined) {
    if (!error || error.code === 'BLOCKED_TODAY') return;
    await this.notice(tx, run, {
      kind: 'RUN_FAILED', title: 'No se pudo hacer una lectura de precios', body: `${error.message}.`,
      groupKey: `collection-failed:${run.channelId}`,
    });
  }

  private async notice(tx: TenantTx, run: Closable, data: { kind: 'CHANNEL_BROKEN' | 'RUN_FAILED'; title: string; body: string; groupKey: string }) {
    await raiseNotice(tx, { tenantId: run.tenantId, userId: null }, { ...data, severity: 'WARNING', link: `/collection/${run.channelId}`, entityType: 'source_channel', entityId: run.channelId });
  }
}
