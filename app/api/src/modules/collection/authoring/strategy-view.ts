// Cómo se enseña una receta con su última prueba, y en qué punto está la que se pidió.
import type { Prisma } from '../../../generated/prisma/client.js';
import { notFound } from '../../../core/errors/app-error.js';
import type { TenantTx } from '../../../core/prisma/prisma.service.js';
import type { StoredError } from '../run-errors.js';
import { recipeHash, type TestMetrics } from './recipe-rules.js';

export const TEST_TASK = 'recipe-test';
/** La clave lleva la receta y quién la pidió: `background_task` no tiene más sitio. */
export const testKey = (strategyId: string, byAgent: boolean, id: string) => `${TEST_TASK}:${strategyId}:${byAgent ? 'a' : 'p'}:${id}`;
export function readTestKey(key: string): { strategyId: string; byAgent: boolean } {
  const [, strategyId, who] = key.split(':');
  return { strategyId, byAgent: who === 'a' };
}

export const strategyInclude = {
  tests: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
  channel: { select: { id: true, name: true, baseUrl: true, currency: true, type: true, status: true } },
} satisfies Prisma.StrategyInclude;
export type StrategyRow = Prisma.StrategyGetPayload<{ include: typeof strategyInclude }>;
export type StoredMetrics = TestMetrics & { problems: string[]; errors: StoredError[] };

/** Prueba correcta y de esta versión exacta. */
export const testedOk = (s: StrategyRow) => s.tests[0]?.passed === true && s.tests[0].recipeHash === recipeHash(s.json);

export async function findStrategy(tx: TenantTx, id: string): Promise<StrategyRow> {
  const row = await tx.strategy.findFirst({ where: { id, archivedAt: null, channel: { archivedAt: null } }, include: strategyInclude });
  if (!row) throw notFound('Receta no encontrada');
  return row;
}

export async function strategyViews(tx: TenantTx, rows: StrategyRow[]) {
  const tasks = rows.length === 0 ? [] : await tx.backgroundTask.findMany({
    where: { type: TEST_TASK, OR: rows.map((s) => ({ idempotencyKey: { startsWith: `${TEST_TASK}:${s.id}:` } })) },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((s) => {
    const task = tasks.find((t) => readTestKey(t.idempotencyKey).strategyId === s.id);
    const [test] = s.tests;
    const metrics = test?.metrics as unknown as StoredMetrics | undefined;
    const testing = task?.status === 'QUEUED' ? 'EN_COLA' : task?.status === 'RUNNING' ? 'EN_CURSO' : null;
    return {
      id: s.id,
      channel: { id: s.channel.id, name: s.channel.name },
      version: s.version,
      status: s.status,
      isActive: s.isActive,
      createdBy: s.createdBy,
      reason: s.reason,
      parentVersion: s.parentVersion,
      createdAt: s.createdAt.toISOString(),
      approvedBy: s.approvedBy,
      approvedAt: s.approvedAt?.toISOString() ?? null,
      canApprove: !s.isActive && testing === null && (s.status === 'BORRADOR' || s.status === 'PROPUESTA') && testedOk(s),
      canRestore: !s.isActive && s.status === 'RETIRADA' && s.approvedAt !== null && testedOk(s),
      testing,
      testError: task?.status === 'FAILED' ? task.error : null,
      lastTest: test && metrics ? { id: test.id, passed: test.passed === true, createdAt: test.createdAt.toISOString(), ...metrics, sample: test.sample } : null,
    };
  });
}

export async function strategyDetail(tx: TenantTx, id: string) {
  const row = await findStrategy(tx, id);
  return { ...(await strategyViews(tx, [row]))[0], json: row.json };
}
