// Qué receta puede correr (RULE-019): la activa de su canal, aprobada por una persona,
// del mismo sitio que el canal y de un sitio que admita lectura automática.
import { Injectable } from '@nestjs/common';
import type { Prisma, Strategy } from '../../generated/prisma/client.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { isDeniedHost } from './reader/safe-reader.js';
import { recipeSchema } from './recipe/recipe.schema.js';
import type { Recipe } from './recipe/recipe.types.js';
import { parseWebUrl, sameSite } from './recipe/site-url.js';
import type { RunErrorCode } from './run-errors.js';

/** Aprobada por una persona y activa. */
export const APPROVED = {
  isActive: true, status: 'APROBADA', approvedBy: { not: null }, approvedAt: { not: null }, archivedAt: null,
} satisfies Prisma.StrategyWhereInput;

/** Canal que se lee solo (los manuales y de importación no tienen web que leer) y no está parado. */
/** Probada y sin decidir: la ve quien aprueba. */
export const PENDING_RECIPE = { status: 'PROPUESTA', archivedAt: null } satisfies Prisma.StrategyWhereInput;
export const READABLE = {
  archivedAt: null, type: { in: ['COMPETIDOR', 'COMPRAVENTA'] }, status: { in: ['ACTIVO', 'CON_ERROR'] },
} satisfies Prisma.SourceChannelWhereInput;
/** Canal que puede leerse ahora mismo. */
export const READY = { ...READABLE, strategies: { some: APPROVED } } satisfies Prisma.SourceChannelWhereInput;

@Injectable()
export class StrategiesService {
  /** La receta que corre a diario en un canal, o null. */
  active(tx: TenantTx, channelId: string): Promise<Strategy | null> {
    return tx.strategy.findFirst({ where: { channelId, ...APPROVED } });
  }

  /** La receta lista para el motor, o por qué no se puede usar. */
  check(json: unknown, baseUrl: string): { recipe: Recipe } | { problem: RunErrorCode } {
    const parsed = recipeSchema.safeParse(json);
    if (!parsed.success) return { problem: 'RECIPE_INVALID' };
    const site = parseWebUrl(parsed.data.entryUrls[0]);
    if (!site || !sameSite(site, baseUrl)) return { problem: 'WRONG_SITE' };
    if (isDeniedHost(site.hostname)) return { problem: 'DENIED_SITE' };
    return { recipe: parsed.data };
  }
}
