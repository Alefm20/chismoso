// Canales con su lectura diaria: cuándo toca, cómo fue la última y con qué receta.
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { conflict, notFound } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { DEFAULT_TZ, toDay, todayIn } from '../fx/exchange-rate.service.js';
import { channelInclude, channelView } from '../market/market-views.js';
import { nextReading } from './channel-health.js';
import type { UpdateChannelSchema } from './collection.schemas.js';
import { taskKey } from './run-state.js';
import { APPROVED, READABLE } from './strategies.service.js';

const include = {
  ...channelInclude,
  strategies: { where: APPROVED, take: 1, select: { version: true, json: true, approvedBy: true, approvedAt: true } },
  runs: { orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: 1 },
} satisfies Prisma.SourceChannelInclude;
type Row = Prisma.SourceChannelGetPayload<{ include: typeof include }>;

@Injectable()
export class ChannelsService {
  constructor(private readonly db: TenantDb) {}

  async list(ctx: RequestCtx) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const rows = await tx.sourceChannel.findMany({ where: { archivedAt: null }, include, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
      return this.views(tx, rows);
    });
  }

  async get(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), (tx) => this.detail(tx, ctx, id));
  }

  /** Pausar corta también la lectura que esté en marcha: el trabajador lo ve en unos segundos. */
  async update(ctx: RequestCtx, id: string, input: z.infer<typeof UpdateChannelSchema>) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM source_channel WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.find(tx, id);
      if (!READABLE.type.in.some((t) => t === before.type)) throw conflict('CHANNEL_NOT_COLLECTED', 'Este canal se anota a mano: no tiene lectura diaria');
      let status: 'ACTIVO' | 'PAUSADO' | undefined = input.status;
      if (status === 'ACTIVO') {
        if (before.strategies.length === 0) throw conflict('NO_APPROVED_RECIPE', 'El canal no tiene una receta aprobada y activa');
        // Ya se está leyendo, aunque con errores: eso lo decide la próxima lectura.
        if (before.status === 'CON_ERROR') status = undefined;
      }
      await tx.sourceChannel.update({ where: { id }, data: { ...(status ? { status } : {}), ...(input.dailyHour !== undefined ? { dailyHour: input.dailyHour } : {}) } });
      const after = await this.detail(tx, ctx, id);
      this.db.describe({ entityId: id, before: { status: before.status, dailyHour: before.dailyHour }, after: { status: after.status, dailyHour: after.dailyHour } });
      return after;
    });
  }

  private async find(tx: TenantTx, id: string): Promise<Row> {
    const row = await tx.sourceChannel.findFirst({ where: { id, archivedAt: null }, include });
    if (!row) throw notFound('Canal no encontrado');
    return row;
  }

  private async detail(tx: TenantTx, ctx: RequestCtx, id: string) {
    const row = await this.find(tx, id);
    const [recipe] = row.strategies;
    return {
      ...(await this.views(tx, [row]))[0],
      recipe: recipe && ctx.permissions.has('estrategias.ver') ? { ...recipe, approvedAt: recipe.approvedAt?.toISOString() ?? null } : null,
    };
  }

  private async views(tx: TenantTx, rows: Row[], now = new Date()) {
    const channelId = { in: rows.map((r) => r.id) };
    const today = await tx.scrapeRun.findMany({ where: { channelId, scheduledFor: toDay(todayIn(DEFAULT_TZ, now)) }, select: { channelId: true } });
    const done = new Set(today.map((r) => r.channelId));
    const success = await tx.scrapeRun.groupBy({ by: ['channelId'], where: { channelId, status: 'COMPLETADA', itemsExtracted: { gt: 0 } }, _max: { endedAt: true } });
    const open = rows.flatMap((r) => r.runs.filter((run) => run.status === 'EN_CURSO').map((run) => taskKey(run.id)));
    const queued = new Set((await tx.backgroundTask.findMany({ where: { idempotencyKey: { in: open }, status: 'QUEUED' }, select: { idempotencyKey: true } })).map((t) => t.idempotencyKey));
    return rows.map((c) => {
      const [run] = c.runs;
      const ready = c.strategies.length > 0 && READABLE.status.in.some((s) => s === c.status) && READABLE.type.in.some((t) => t === c.type);
      return {
        ...channelView(c),
        dailyHour: c.dailyHour,
        method: c.method as string | null,
        recipeVersion: c.strategies[0]?.version ?? null,
        nextRunAt: ready && c.dailyHour !== null ? nextReading(c.dailyHour, now, done.has(c.id)).toISOString() : null,
        lastRun: run
          ? {
              id: run.id, status: run.status, queued: queued.has(taskKey(run.id)), startedAt: run.startedAt.toISOString(), endedAt: run.endedAt?.toISOString() ?? null,
              itemsExtracted: run.itemsExtracted, itemsWithoutPrice: run.itemsWithoutPrice,
            }
          : null,
        lastSuccessAt: success.find((s) => s.channelId === c.id)?._max.endedAt?.toISOString() ?? null,
      };
    });
  }
}
