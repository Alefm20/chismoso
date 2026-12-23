// Solo en el trabajador: hace las pruebas de receta pedidas, de una en una, y guarda la
// muestra. No escribe ofertas ni precios.
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { BackgroundTask, Prisma } from '../../../generated/prisma/client.js';
import { AuditService } from '../../../core/audit/audit.service.js';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../../core/system-settings/system-settings.service.js';
import { RecipeProcessError, RecipeReader } from '../recipe-process.js';
import type { Recipe } from '../recipe/recipe.types.js';
import { errorName, publicErrors, runError, type StoredError } from '../run-errors.js';
import type { ReadItem } from '../run-result.schema.js';
import { siteOf } from '../runs.service.js';
import { StrategiesService } from '../strategies.service.js';
import { clean } from './page-digest.js';
import { metricsOf, ownLink, recipeHash, SAMPLE_SIZE, testProblems, testRecipe, type TestMetrics } from './recipe-rules.js';
import { findStrategy, readTestKey, type StoredMetrics, type StrategyRow, TEST_TASK } from './strategy-view.js';

/** Más de lo que puede durar una prueba: su trabajador ya no existe. */
const LOST_AFTER_MS = 5 * 60_000;
const NOTHING = { found: 0, withTitle: 0, withPrice: 0, withLink: 0, incomplete: 0, sampleIncomplete: 0, withErrors: 0, skipped: 0, pagesRead: 0, complete: false, seconds: 0 };

const sampleItem = (i: ReadItem, recipe: Recipe, siteUrl: string, currency: string | null) => ({
  title: i.title && clean(i.title, 300),
  price: i.price,
  currency: i.currency ?? currency,
  sku: i.sku && clean(i.sku, 120, true),
  brand: i.brand && clean(i.brand, 120),
  available: i.availability === null ? null : i.availability === 'IN_STOCK',
  url: ownLink(i, recipe, siteUrl),
  category: i.categoryKey && clean(i.categoryKey, 120),
  problems: i.errors.map((e) => ({ field: e.field, code: e.code })),
});

@Injectable()
export class RecipeTestWorker implements OnModuleDestroy {
  private readonly logger = new Logger(RecipeTestWorker.name);
  private readonly closing = new AbortController();
  private working: Promise<void> | null = null;

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly system: SystemSettingsService,
    private readonly strategies: StrategiesService,
    private readonly reader: RecipeReader,
  ) {}

  async onModuleDestroy() {
    this.closing.abort();
    await this.working;
  }

  @Interval(2000)
  tick(): Promise<void> {
    this.working ??= this.sweep()
      .catch((err: unknown) => this.logger.error(`pruebas de receta: ${errorName(err)}`))
      .finally(() => {
        this.working = null;
      });
    return this.working;
  }

  private async sweep(): Promise<void> {
    for (const tenantId of await this.db.activeTenantIds()) {
      if (this.closing.signal.aborted) return;
      const task = await this.claim(tenantId);
      if (!task) continue;
      try {
        await this.run(task);
      } catch (err) {
        this.logger.error(`prueba ${task.id}: ${errorName(err)}`);
        await this.fail(task, runError(this.closing.signal.aborted ? 'INTERRUPTED' : 'INTERNAL').message);
      }
    }
  }

  private claim(tenantId: string): Promise<BackgroundTask | null> {
    return this.db.run(tenantId, async (tx) => {
      await tx.backgroundTask.updateMany({
        where: { type: TEST_TASK, status: 'RUNNING', updatedAt: { lt: new Date(Date.now() - LOST_AFTER_MS) } },
        data: { status: 'FAILED', error: runError('INTERRUPTED').message, finishedAt: new Date() },
      });
      const next = await tx.backgroundTask.findFirst({ where: { type: TEST_TASK, status: 'QUEUED' }, orderBy: { createdAt: 'asc' } });
      if (!next) return null;
      // Otro trabajador pudo adelantarse.
      const { count } = await tx.backgroundTask.updateMany({ where: { id: next.id, status: 'QUEUED' }, data: { status: 'RUNNING', startedAt: new Date(), attempts: 1 } });
      return count === 1 ? next : null;
    });
  }

  private fail(task: BackgroundTask, error: string) {
    return this.db.run(task.tenantId, (tx) => tx.backgroundTask.updateMany({ where: { id: task.id, status: 'RUNNING' }, data: { status: 'FAILED', error, finishedAt: new Date() } }));
  }

  private async run(task: BackgroundTask): Promise<void> {
    const { tenantId } = task;
    if ((await this.system.get(tenantId)).killSwitch) return void (await this.fail(task, runError('KILL_SWITCH').message));
    const strategy = await this.db.run(tenantId, (tx) => findStrategy(tx, readTestKey(task.idempotencyKey).strategyId));
    const { baseUrl } = strategy.channel;
    // La lectura diaria pudo empezar entretanto: nunca dos a la vez en el mismo sitio.
    const reading = await this.db.run(tenantId, (tx) => tx.scrapeRun.findMany({ where: { status: 'EN_CURSO' }, select: { channel: { select: { baseUrl: true } } } }));
    if (reading.some((r) => siteOf(r.channel.baseUrl) === siteOf(baseUrl))) return void (await this.fail(task, 'El sitio se está leyendo ahora: repite la prueba cuando termine'));
    const checked = this.strategies.check(strategy.json, baseUrl);
    if ('problem' in checked) return void (await this.fail(task, runError(checked.problem).message));
    const currency = strategy.channel.currency?.trim() ?? null;
    try {
      const result = await this.reader.read(testRecipe(checked.recipe), this.closing.signal);
      const metrics = metricsOf(result, checked.recipe, baseUrl, currency);
      await this.save(task, strategy, metrics, testProblems(metrics, checked.recipe), publicErrors(result.errors, baseUrl), result.items.slice(0, SAMPLE_SIZE).map((i) => sampleItem(i, checked.recipe, baseUrl, currency)));
    } catch (err) {
      if (!(err instanceof RecipeProcessError) || this.closing.signal.aborted) throw err;
      const error = runError(err.code);
      await this.save(task, strategy, { ...NOTHING, stopReason: err.code }, [error.message], [error], []);
    }
  }

  private async save(task: BackgroundTask, strategy: StrategyRow, metrics: TestMetrics, problems: string[], errors: StoredError[], sample: object[]): Promise<void> {
    const { tenantId, userId } = task;
    const { byAgent } = readTestKey(task.idempotencyKey);
    const passed = problems.length === 0;
    const stored: StoredMetrics = { ...metrics, problems, errors: errors.slice(0, 20) };
    await this.db.run(tenantId, async (tx) => {
      const { count } = await tx.backgroundTask.updateMany({ where: { id: task.id, status: 'RUNNING' }, data: { status: 'COMPLETED', finishedAt: new Date() } });
      if (count === 0) return; // Se dio por perdida: no vale.
      const test = await tx.recipeTest.create({
        data: {
          tenantId, strategyId: strategy.id, sample: sample as Prisma.InputJsonValue, metrics: stored as unknown as Prisma.InputJsonValue,
          recipeHash: recipeHash(strategy.json), passed, createdBy: byAgent ? 'AGENTE' : 'PERSONA',
        },
      });
      const { count: pending } = await tx.strategy.updateMany({ where: { id: strategy.id, status: { in: ['BORRADOR', 'PROPUESTA'] } }, data: { status: passed ? 'PROPUESTA' : 'BORRADOR' } });
      if (passed && byAgent && pending > 0) {
        await tx.notification.createMany({
          data: [{
            tenantId, kind: 'RECIPE_PENDING', title: `Hay una receta por aprobar para «${strategy.channel.name}»`, body: `La prueba leyó ${metrics.found} productos. Revisa la muestra antes de activarla.`,
            link: `/collection/${strategy.channelId}?tab=recipe`, entityType: 'strategy', entityId: strategy.id, dedupeKey: `recipe-pending:${strategy.id}`,
          }],
          skipDuplicates: true,
        });
      }
      await this.audit.record(
        {
          tenantId, userId, actorType: 'SYSTEM', actorId: TEST_TASK, action: 'estrategias.probada', entityType: 'strategy', entityId: strategy.id,
          after: { testId: test.id, passed, found: metrics.found, withPrice: metrics.withPrice, stopReason: metrics.stopReason },
        },
        tx,
      );
    });
  }
}
