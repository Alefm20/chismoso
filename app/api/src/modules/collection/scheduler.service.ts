// Cola de lecturas: pone las del día, recupera las que perdió un trabajador y reparte
// las pendientes. Puede haber varios trabajadores: quién lee qué se decide en la base.
import { Injectable } from '@nestjs/common';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { DEFAULT_TZ, toDay, todayIn } from '../fx/exchange-rate.service.js';
import { hourOf } from './channel-health.js';
import { type RunErrorCode, withRetry } from './run-errors.js';
import { type ActiveRun, lockRun, runIdOf, TASK_TYPE, taskKey } from './run-state.js';
import { blockedSites, RunsService, siteOf } from './runs.service.js';
import { APPROVED, READY, READABLE, StrategiesService } from './strategies.service.js';

/** Lecturas a la vez entre todos los trabajadores: cada una puede ocupar 500 MB. */
export const MAX_RUNNING = 3;
/** Una empresa sola no ocupa todos los puestos. */
export const MAX_PER_TENANT = 2;
export const MAX_ATTEMPTS = 3;
/** Sin latido durante este tiempo, su trabajador ya no existe. */
export const LOST_AFTER_MS = 3 * 60_000;
// Número propio para que los trabajadores repartan de uno en uno.
const CLAIM_LOCK = 70_211_902;

export type Claimed = ActiveRun & { json: unknown; problem: RunErrorCode | null };
export type Going = 'GOING' | 'LOST' | 'KILL_SWITCH' | 'CHANNEL_CHANGED';

@Injectable()
export class CollectionSchedulerService {
  constructor(
    private readonly db: TenantDb,
    private readonly system: SystemSettingsService,
    private readonly runs: RunsService,
    private readonly strategies: StrategiesService,
  ) {}

  /** Con la parada de emergencia no se pone ni se empieza nada. */
  paused(tenantId: string): Promise<boolean> {
    return this.system.pausedByKillSwitch(tenantId, TASK_TYPE);
  }

  /** Pone en cola los canales cuya hora ya pasó y que hoy no tienen lectura. */
  async enqueueDue(tenantId: string, now: Date): Promise<void> {
    const today = toDay(todayIn(DEFAULT_TZ, now));
    await this.db.run(tenantId, async (tx) => {
      const due = await tx.sourceChannel.findMany({
        where: { ...READY, dailyHour: { lte: hourOf(now) }, runs: { none: { OR: [{ scheduledFor: today }, { status: 'EN_CURSO' }] } } },
        select: { id: true },
      });
      if (due.length > 0) await this.runs.open(tx, { tenantId, userId: null }, due.map((c) => c.id), now, today);
    });
  }

  /**
   * Lecturas cuyo trabajador dejó de latir. Si empezó hoy vuelve a la cola, la misma
   * fila; si es de otro día se cierra, porque la de hoy va aparte.
   */
  async recover(tenantId: string, now: Date): Promise<void> {
    const before = new Date(Date.now() - LOST_AFTER_MS);
    const lost = await this.db.run(tenantId, async (tx) => {
      const tasks = await tx.backgroundTask.findMany({ where: { type: TASK_TYPE, status: 'RUNNING', updatedAt: { lt: before } } });
      const runs = await tx.scrapeRun.findMany({ where: { id: { in: tasks.map((t) => runIdOf(t.idempotencyKey)) }, status: 'EN_CURSO' }, include: { channel: true } });
      return runs.map((run) => ({ run, task: tasks.find((t) => t.idempotencyKey === taskKey(run.id))! }));
    });
    for (const { run, task } of lost) {
      const again = task.attempts < MAX_ATTEMPTS && todayIn(DEFAULT_TZ, run.startedAt) === todayIn(DEFAULT_TZ, now);
      await this.db.run(tenantId, async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM scrape_run WHERE id = ${run.id}::uuid FOR UPDATE`;
        const { count } = await tx.backgroundTask.updateMany({ where: { id: task.id, status: 'RUNNING', updatedAt: { lt: before } }, data: { status: again ? 'QUEUED' : 'RUNNING' } });
        // Otro trabajador se adelantó, o volvió a latir.
        if (count === 0 || again) return;
        await this.runs.closeLost(tx, { id: run.id, tenantId, userId: run.userId, channelId: run.channelId });
      });
    }
  }

  /**
   * Elige la siguiente lectura y la marca como empezada. Un canal a la vez por sitio,
   * contando todas las empresas. `busy`: sitios que este proceso aún no ha soltado.
   */
  claim(eligible: ReadonlySet<string>, busy: ReadonlySet<string>, now: Date): Promise<Claimed | null> {
    return withRetry(async () => {
      const tenantIds = await this.db.activeTenantIds();
      return this.db.runAcross(async (tx, use) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK}::bigint)`;
        const sites = new Set(busy);
        const blocked = new Set<string>();
        const running = new Map<string, number>();
        const waiting: { tenantId: string; runId: string; site: string; since: Date }[] = [];
        for (const tenantId of tenantIds) {
          await use(tenantId);
          for (const site of await blockedSites(tx, now)) blocked.add(site);
          const open = await tx.scrapeRun.findMany({ where: { status: 'EN_CURSO' }, select: { id: true, channel: { select: { baseUrl: true } } } });
          if (open.length === 0) continue;
          const tasks = await tx.backgroundTask.findMany({ where: { idempotencyKey: { in: open.map((r) => taskKey(r.id)) } } });
          for (const task of tasks) {
            const runId = runIdOf(task.idempotencyKey);
            const site = siteOf(open.find((r) => r.id === runId)!.channel.baseUrl);
            if (task.status === 'RUNNING') {
              sites.add(site);
              running.set(tenantId, (running.get(tenantId) ?? 0) + 1);
            } else if (task.status === 'QUEUED' && eligible.has(tenantId)) waiting.push({ tenantId, runId, site, since: task.createdAt });
          }
        }
        const load = (tenantId: string) => running.get(tenantId) ?? 0;
        if ([...running.values()].reduce((a, b) => a + b, 0) >= MAX_RUNNING) return null;
        const next = waiting
          .filter((w) => load(w.tenantId) < MAX_PER_TENANT && !sites.has(w.site))
          .sort((a, b) => load(a.tenantId) - load(b.tenantId) || a.since.getTime() - b.since.getTime())
          .at(0);
        if (!next) return null;
        await use(next.tenantId);
        return this.start(tx, next.tenantId, next.runId, blocked.has(next.site), now);
      });
    });
  }

  private async start(tx: TenantTx, tenantId: string, id: string, blockedToday: boolean, now: Date): Promise<Claimed> {
    const task = await tx.backgroundTask.update({
      where: { tenantId_idempotencyKey: { tenantId, idempotencyKey: taskKey(id) } },
      data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 } },
    });
    // La receta es la que esté activa ahora, no la de cuando se pidió.
    const run = await tx.scrapeRun.findUniqueOrThrow({ where: { id }, include: { channel: true } });
    const { channel } = run;
    const ready = await tx.sourceChannel.count({ where: { id: channel.id, ...READY } });
    const strategy = ready ? await this.strategies.active(tx, channel.id) : null;
    const newer = await tx.scrapeRun.count({ where: { channelId: channel.id, id: { not: id }, createdAt: { gt: run.createdAt } } });
    await tx.scrapeRun.update({ where: { id }, data: { startedAt: now, strategyId: strategy?.id ?? null } });
    return {
      id, tenantId, userId: run.userId, channelId: channel.id, channelName: channel.name, competitorId: channel.competitorId, currency: channel.currency?.trim() ?? null,
      strategyId: strategy?.id ?? null, site: siteOf(channel.baseUrl), baseUrl: channel.baseUrl, startedAt: now, day: todayIn(DEFAULT_TZ, now), attempt: task.attempts,
      json: strategy?.json ?? null,
      problem: !strategy ? 'NO_APPROVED_RECIPE' : newer > 0 ? 'SUPERSEDED' : blockedToday ? 'BLOCKED_TODAY' : null,
    };
  }

  /** Deja constancia de que sigue viva y dice si debe seguir. */
  async heartbeat(run: ActiveRun): Promise<Going> {
    if (await this.paused(run.tenantId)) return 'KILL_SWITCH';
    return this.db.run(run.tenantId, async (tx) => {
      const { count } = await tx.backgroundTask.updateMany({
        where: { idempotencyKey: taskKey(run.id), status: 'RUNNING', attempts: run.attempt },
        data: { updatedAt: new Date() },
      });
      if (count === 0) return 'LOST';
      const ready = await tx.sourceChannel.count({ where: { id: run.channelId, ...READABLE, strategies: { some: { id: run.strategyId ?? undefined, ...APPROVED } } } });
      return ready ? 'GOING' : 'CHANNEL_CHANGED';
    });
  }

  /** Vuelve a la cola para otro intento. False si ya no le quedan. */
  async release(run: ActiveRun): Promise<boolean> {
    if (run.attempt >= MAX_ATTEMPTS) return false;
    await withRetry(() =>
      this.db.run(run.tenantId, async (tx) => {
        await lockRun(tx, run);
        await tx.backgroundTask.updateMany({ where: { idempotencyKey: taskKey(run.id) }, data: { status: 'QUEUED' } });
      }),
    );
    return true;
  }
}
