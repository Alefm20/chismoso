import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { RepairService } from './authoring/repair.service.js';
import { PersistItems } from './persist-items.js';
import { RecipeProcessError, RecipeReader } from './recipe-process.js';
import { errorName } from './run-errors.js';
import { RunLostError } from './run-state.js';
import { RunsService } from './runs.service.js';
import { type Claimed, CollectionSchedulerService, type Going } from './scheduler.service.js';
import { StrategiesService } from './strategies.service.js';

type StopReason = Exclude<Going, 'GOING'> | 'CLOSING';

/** La lectura debe parar antes de terminar. */
class StoppedError extends Error {}

/**
 * Solo en el proceso trabajador. Cada minuto pone en cola lo que toca y empieza lo que
 * quepa, sin esperar a que termine: un sitio lento no retrasa a los demás. Se lee en un
 * proceso hijo y sin ninguna transacción abierta; después se guarda por lotes.
 */
@Injectable()
export class RunWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RunWorker.name);
  /** Cada cuánto late y mira si debe parar. */
  watchMs = 5000;
  /** Los tests ponen la fecha. */
  clock = () => new Date();
  private ticking: Promise<void> | null = null;
  private filling: Promise<void> = Promise.resolve();
  /** Lecturas de este proceso, con el sitio que ocupan. */
  private readonly active = new Map<Promise<void>, string>();
  private readonly closing = new AbortController();

  constructor(
    private readonly db: TenantDb,
    private readonly scheduler: CollectionSchedulerService,
    private readonly runs: RunsService,
    private readonly strategies: StrategiesService,
    private readonly persist: PersistItems,
    private readonly reader: RecipeReader,
    private readonly repair: RepairService,
  ) {}

  onApplicationBootstrap() {
    // Lo que perdió otro proceso no espera al primer minuto. Sin retrasar el arranque.
    void this.tick();
  }

  async onModuleDestroy() {
    this.closing.abort();
    await this.drain();
  }

  @Cron(CronExpression.EVERY_MINUTE)
  tick(): Promise<void> {
    this.ticking ??= this.schedule().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  /** Espera a que no quede nada leyéndose. */
  async drain(): Promise<void> {
    await this.ticking;
    await this.filling;
    while (this.active.size > 0) {
      await Promise.all(this.active.keys());
      await this.filling;
    }
  }

  private async schedule(): Promise<void> {
    const now = this.clock();
    await this.eachTenant('la cola', async (tenantId) => {
      await this.scheduler.recover(tenantId, now);
      if (!(await this.scheduler.paused(tenantId))) await this.scheduler.enqueueDue(tenantId, now);
    });
    await this.fill();
  }

  /** El fallo de una empresa no detiene a las demás. */
  private async eachTenant(what: string, work: (tenantId: string) => Promise<void>): Promise<void> {
    let tenantIds: string[] = [];
    try {
      tenantIds = await this.db.activeTenantIds();
    } catch (err) {
      this.logger.error(`recogida: ${errorName(err)}`);
    }
    for (const tenantId of tenantIds) {
      if (this.closing.signal.aborted) return;
      try {
        await work(tenantId);
      } catch (err) {
        this.logger.error(`recogida, ${what} de la empresa ${tenantId}: ${errorName(err)}`);
      }
    }
  }

  /** Empieza lecturas hasta que no quepan más. De una en una: dos repartos a la vez no aportan nada. */
  private fill(): Promise<void> {
    this.filling = this.filling.then(async () => {
      const eligible = new Set<string>();
      await this.eachTenant('el reparto', async (tenantId) => {
        if (!(await this.scheduler.paused(tenantId))) eligible.add(tenantId);
      });
      try {
        while (!this.closing.signal.aborted) {
          const run = await this.scheduler.claim(eligible, new Set(this.active.values()), this.clock());
          if (!run) return;
          this.launch(run);
        }
      } catch (err) {
        this.logger.error(`recogida, reparto: ${errorName(err)}`);
      }
    });
    return this.filling;
  }

  private launch(run: Claimed): void {
    const work: Promise<void> = this.execute(run)
      .then(() => this.repair.propose(run.tenantId, run.channelId))
      .catch((err: unknown) => {
        // No se pudo ni cerrar: se recuperará cuando falte su latido.
        if (!(err instanceof RunLostError)) this.logger.error(`lectura ${run.id}: ${errorName(err)}`);
      })
      .finally(() => {
        this.active.delete(work);
        if (!this.closing.signal.aborted) void this.fill();
      });
    this.active.set(work, run.site);
  }

  private async execute(run: Claimed): Promise<void> {
    if (run.problem) return this.runs.fail(run, run.problem, { cancelled: run.problem === 'NO_APPROVED_RECIPE' || run.problem === 'SUPERSEDED' });
    const checked = this.strategies.check(run.json, run.baseUrl);
    if ('problem' in checked) return this.runs.fail(run, checked.problem, { broken: true });

    const stop = new AbortController();
    let reason: StopReason | null = null;
    const halt = (why: StopReason) => {
      reason ??= why;
      stop.abort();
    };
    const onClose = () => halt('CLOSING');
    this.closing.signal.addEventListener('abort', onClose, { once: true });
    if (this.closing.signal.aborted) onClose();
    const watch = setInterval(() => {
      this.scheduler.heartbeat(run).then(
        (state) => state !== 'GOING' && halt(state),
        () => undefined, // Un corte de la base no detiene la lectura.
      );
    }, this.watchMs);
    const going = () => {
      if (stop.signal.aborted) throw new StoppedError();
    };
    try {
      const reading = await this.reader.read(checked.recipe, stop.signal);
      const saved = await this.persist.save(run, checked.recipe, reading, going);
      going();
      await this.runs.finish(run, reading, saved);
    } catch (err) {
      await this.failed(run, err, reason);
    } finally {
      clearInterval(watch);
      this.closing.signal.removeEventListener('abort', onClose);
    }
  }

  private async failed(run: Claimed, err: unknown, reason: StopReason | null): Promise<void> {
    if (err instanceof RunLostError || reason === 'LOST') return;
    if (reason === 'KILL_SWITCH' || reason === 'CHANNEL_CHANGED') return this.runs.fail(run, reason, { cancelled: true });
    if (reason === null && err instanceof RecipeProcessError) {
      this.logger.warn(`lectura ${run.id}: ${err.code}`);
      return this.runs.fail(run, err.code, { broken: true });
    }
    if (reason === null) this.logger.error(`lectura ${run.id}: ${errorName(err)}`);
    // Se cierra el trabajador o falló la base: otro intento, con la misma ejecución.
    if (!(await this.scheduler.release(run))) await this.runs.fail(run, reason === null ? 'INTERNAL' : 'INTERRUPTED');
  }
}
