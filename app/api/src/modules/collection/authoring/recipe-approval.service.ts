// Activar una receta: solo una persona con estrategias.aprobar y solo si la última prueba
// de esa misma versión fue correcta. La versión activa cambia en una sola transacción.
import { Injectable } from '@nestjs/common';
import type { CollectionMethod } from '../../../generated/prisma/client.js';
import { tenantOf, type RequestCtx } from '../../../core/context/request-context.js';
import { conflict, forbidden, unprocessable } from '../../../core/errors/app-error.js';
import { assertUuid } from '../../../core/iam/iam.service.js';
import type { TenantTx } from '../../../core/prisma/prisma.service.js';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import type { Recipe } from '../recipe/recipe.types.js';
import { runError } from '../run-errors.js';
import { StrategiesService } from '../strategies.service.js';
import { findStrategy, strategyDetail, type StrategyRow, testedOk } from './strategy-view.js';

const METHOD: Record<Recipe['method'], CollectionMethod> = { 'json-ld': 'JSON_LD', html: 'HTML', 'json-api': 'JSON_API', browser: 'BROWSER' };
/** La tienda puede haber cambiado desde entonces. */
const TEST_VALID_MS = 7 * 86_400_000;

/** Lanza si esa versión no se puede aprobar ahora. */
export function assertApprovable(s: StrategyRow): void {
  if (s.isActive) throw conflict('RECIPE_ACTIVE', 'Esa receta ya es la activa');
  if (s.status !== 'BORRADOR' && s.status !== 'PROPUESTA') throw conflict('RECIPE_RETIRED', 'Esa versión ya se aprobó antes: usa «volver a esta versión»');
  if (!testedOk(s)) throw conflict('RECIPE_NOT_TESTED', 'La receta no tiene una prueba correcta: pruébala antes de aprobarla');
  if (s.tests[0].createdAt.getTime() < Date.now() - TEST_VALID_MS) throw conflict('RECIPE_TEST_OLD', 'La prueba tiene más de una semana: repítela antes de aprobar');
}

/** Lanza si no es una versión anterior que una persona ya aprobó tras probarla. */
function assertRestorable(s: StrategyRow): void {
  if (s.isActive) throw conflict('RECIPE_ACTIVE', 'Esa receta ya es la activa');
  if (s.status !== 'RETIRADA' || !s.approvedAt) throw conflict('RECIPE_NOT_APPROVED', 'Solo se puede volver a una versión que ya estuvo aprobada');
  if (!testedOk(s)) throw conflict('RECIPE_NOT_TESTED', 'Esa versión no tiene una prueba correcta: pruébala antes de volver a ella');
}

@Injectable()
export class RecipeApprovalService {
  constructor(
    private readonly db: TenantDb,
    private readonly strategies: StrategiesService,
  ) {}

  approve(ctx: RequestCtx, id: string, dailyHour?: number) {
    return this.change(ctx, id, assertApprovable, dailyHour);
  }

  restore(ctx: RequestCtx, id: string) {
    return this.change(ctx, id, assertRestorable);
  }

  private async change(ctx: RequestCtx, id: string, check: (s: StrategyRow) => void, dailyHour?: number) {
    assertUuid(id);
    // Además del permiso y el @WebOnly de la ruta: el asistente nunca activa una receta.
    if (ctx.client !== 'web' || !ctx.permissions.has('estrategias.aprobar')) throw forbidden();
    return this.db.run(tenantOf(ctx), async (tx) => {
      const { channelId } = await findStrategy(tx, id);
      await tx.$queryRaw`SELECT 1 FROM source_channel WHERE id = ${channelId}::uuid FOR UPDATE`;
      // Otra vez, ya en espera: lo que se comprueba es lo que se activa.
      const strategy = await findStrategy(tx, id);
      check(strategy);
      const checked = this.strategies.check(strategy.json, strategy.channel.baseUrl);
      if ('problem' in checked) throw unprocessable(checked.problem, runError(checked.problem).message);
      const before = await this.strategies.active(tx, channelId);
      await this.activate(tx, ctx.userId, strategy, METHOD[checked.recipe.method], dailyHour);
      this.db.describe({ entityId: id, before: { channelId, activeVersion: before?.version ?? null }, after: { channelId, activeVersion: strategy.version } });
      return strategyDetail(tx, id);
    });
  }

  private async activate(tx: TenantTx, userId: string, { id, channelId, channel }: StrategyRow, method: CollectionMethod, dailyHour?: number) {
    await tx.strategy.updateMany({ where: { channelId, isActive: true }, data: { isActive: false, status: 'RETIRADA' } });
    await tx.strategy.update({ where: { id }, data: { isActive: true, status: 'APROBADA', approvedBy: userId, approvedAt: new Date() } });
    await tx.sourceChannel.update({
      where: { id: channelId },
      data: {
        method,
        // La salud era de la receta anterior: la dirá la próxima lectura.
        health: null,
        // Si alguien lo pausó, sigue pausado.
        ...(channel.status === 'PAUSADO' ? {} : { status: 'ACTIVO' as const }),
        ...(dailyHour === undefined ? {} : { dailyHour }),
      },
    });
    // La reparación que aún no había empezado ya no hace falta.
    await tx.agentPlan.updateMany({ where: { entityType: 'source_channel', entityId: channelId, status: 'PROPOSED' }, data: { status: 'EXPIRED' } });
  }
}
