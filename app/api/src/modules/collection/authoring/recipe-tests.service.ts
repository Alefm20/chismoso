// Borradores de receta y sus pruebas. Un borrador no lee nada a diario: solo una prueba
// correcta de esa misma versión permite que una persona la apruebe (recipe-approval).
// Aquí la prueba solo se pide: la hace el trabajador (recipe-test.worker).
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { Prisma } from '../../../generated/prisma/client.js';
import { tenantOf, type RequestCtx } from '../../../core/context/request-context.js';
import { AppError, conflict, notFound, unprocessable } from '../../../core/errors/app-error.js';
import { assertUuid } from '../../../core/iam/iam.service.js';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import { SystemSettingsService } from '../../../core/system-settings/system-settings.service.js';
import type { CreateStrategySchema } from '../collection.schemas.js';
import { recipeSchema } from '../recipe/recipe.schema.js';
import { runError } from '../run-errors.js';
import { blockedSites, siteOf } from '../runs.service.js';
import { READABLE, StrategiesService } from '../strategies.service.js';
import { clean } from './page-digest.js';
import { draftProblems } from './recipe-rules.js';
import { findStrategy, strategyDetail, strategyInclude, strategyViews, TEST_TASK, testKey } from './strategy-view.js';

export const TESTS_PER_HOUR = 20;

@Injectable()
export class RecipeTestsService {
  constructor(
    private readonly db: TenantDb,
    private readonly system: SystemSettingsService,
    private readonly strategies: StrategiesService,
  ) {}

  async list(ctx: RequestCtx, channelId: string) {
    assertUuid(channelId);
    return this.db.run(tenantOf(ctx), async (tx) => {
      if (!(await tx.sourceChannel.count({ where: { id: channelId, archivedAt: null } }))) throw notFound('Canal no encontrado');
      return strategyViews(tx, await tx.strategy.findMany({ where: { channelId, archivedAt: null }, include: strategyInclude, orderBy: { version: 'desc' }, take: 50 }));
    });
  }

  async get(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), (tx) => strategyDetail(tx, id));
  }

  /** Guarda una versión nueva; las anteriores no se tocan nunca. */
  async createDraft(ctx: RequestCtx, channelId: string, input: z.infer<typeof CreateStrategySchema>) {
    assertUuid(channelId);
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      // Espera a otra que se esté guardando: el número de versión no se repite.
      await tx.$queryRaw`SELECT 1 FROM source_channel WHERE id = ${channelId}::uuid FOR UPDATE`;
      const channel = await tx.sourceChannel.findFirst({ where: { id: channelId, archivedAt: null } });
      if (!channel) throw notFound('Canal no encontrado');
      if (!READABLE.type.in.some((t) => t === channel.type)) throw conflict('CHANNEL_NOT_COLLECTED', 'Este canal se anota a mano: no tiene lectura diaria');
      const last = await tx.strategy.findFirst({ where: { channelId }, orderBy: { version: 'desc' }, select: { version: true } });
      const version = (last?.version ?? 0) + 1;
      const parsed = recipeSchema.safeParse({ ...input.json, version });
      if (!parsed.success) {
        const problems = parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || 'receta'}: ${i.message}`);
        throw unprocessable('RECIPE_INVALID', `La receta no es válida: ${problems.join('; ')}`, { problems });
      }
      const checked = this.strategies.check(parsed.data, channel.baseUrl);
      if ('problem' in checked) throw unprocessable(checked.problem, runError(checked.problem).message);
      const problems = draftProblems(checked.recipe, channel.currency?.trim() ?? null);
      if (problems.length > 0) throw unprocessable('RECIPE_INVALID', `A la receta le falta algo: ${problems.join('; ')}`, { problems });
      const active = await this.strategies.active(tx, channelId);
      const created = await tx.strategy.create({
        data: {
          tenantId, channelId, version, json: checked.recipe as unknown as Prisma.InputJsonValue, createdBy: ctx.client === 'plugin' ? 'AGENTE' : 'PERSONA',
          parentVersion: active?.version ?? null, reason: input.reason ? clean(input.reason, 500) : null,
        },
      });
      this.db.describe({ entityId: created.id, before: null, after: { channelId, version, method: checked.recipe.method } });
      return strategyDetail(tx, created.id);
    });
  }

  /** Deja pedida la prueba. Una a la vez por canal. */
  async requestTest(ctx: RequestCtx, id: string) {
    assertUuid(id);
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      const { channelId } = await findStrategy(tx, id);
      await tx.$queryRaw`SELECT 1 FROM source_channel WHERE id = ${channelId}::uuid FOR UPDATE`;
      const strategy = await findStrategy(tx, id);
      const { channel } = strategy;
      const checked = this.strategies.check(strategy.json, channel.baseUrl);
      if ('problem' in checked) throw unprocessable(checked.problem, runError(checked.problem).message);
      if ((await this.system.get(tenantId)).killSwitch) throw conflict('KILL_SWITCH', 'La parada de emergencia está activa: quítala antes de leer');
      if ((await blockedSites(tx, new Date())).includes(siteOf(channel.baseUrl))) throw conflict('SITE_BLOCKED_TODAY', 'El sitio ya bloqueó una lectura hoy: prueba mañana');
      if (await tx.scrapeRun.count({ where: { channelId, status: 'EN_CURSO' } })) throw conflict('RUN_IN_PROGRESS', 'El canal se está leyendo ahora: prueba la receta cuando termine');
      const siblings = await tx.strategy.findMany({ where: { channelId }, select: { id: true } });
      const open = await tx.backgroundTask.count({
        where: { type: TEST_TASK, status: { in: ['QUEUED', 'RUNNING'] }, OR: siblings.map((s) => ({ idempotencyKey: { startsWith: `${TEST_TASK}:${s.id}:` } })) },
      });
      if (open > 0) throw conflict('TEST_IN_PROGRESS', 'Ya hay una prueba de este canal en marcha: espera a que termine');
      if ((await tx.backgroundTask.count({ where: { type: TEST_TASK, createdAt: { gt: new Date(Date.now() - 3_600_000) } } })) >= TESTS_PER_HOUR) {
        throw new AppError(429, 'TOO_MANY_TESTS', 'Se han hecho demasiadas pruebas en una hora: espera un rato');
      }
      await tx.backgroundTask.create({
        data: { tenantId, type: TEST_TASK, idempotencyKey: testKey(id, ctx.client === 'plugin', randomUUID()), executor: 'SYSTEM', userId: ctx.userId, maxAttempts: 1 },
      });
      this.db.describe({ entityId: id, before: null, after: { channelId, version: strategy.version } });
      return strategyDetail(tx, id);
    });
  }
}
