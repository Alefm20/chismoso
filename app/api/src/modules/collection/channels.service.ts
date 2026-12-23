// Canales con su lectura diaria: cuándo toca, cómo fue la última y con qué receta.
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { AppError, conflict, notFound } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { DEFAULT_TZ, toDay, todayIn } from '../fx/exchange-rate.service.js';
import { channelInclude, channelView } from '../market/market-views.js';
import { nextReading } from './channel-health.js';
import { readableUrl } from './authoring/page-reader.service.js';
import type { ChannelsQuerySchema, CreateWebChannelSchema, UpdateChannelSchema } from './collection.schemas.js';
import { siteKey } from './recipe/site-url.js';
import { taskKey } from './run-state.js';
import { RunsService, siteOf } from './runs.service.js';
import { APPROVED, PENDING_RECIPE, READABLE } from './strategies.service.js';

const include = {
  ...channelInclude,
  strategies: { where: APPROVED, take: 1, select: { version: true, json: true, approvedBy: true, approvedAt: true } },
  runs: { orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: 1 },
} satisfies Prisma.SourceChannelInclude;
type Row = Prisma.SourceChannelGetPayload<{ include: typeof include }>;

@Injectable()
export class ChannelsService {
  constructor(
    private readonly db: TenantDb,
    private readonly runs: RunsService,
  ) {}

  async list(ctx: RequestCtx, q: z.infer<typeof ChannelsQuerySchema> = {}) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const rows = await tx.sourceChannel.findMany({ where: { archivedAt: q.archived ? { not: null } : null }, include, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
      return this.views(tx, ctx, rows);
    });
  }

  /** Ficha, también archivada. */
  async get(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), (tx) => this.detail(tx, ctx, id));
  }

  /** Un canal por sitio y empresa. Nace en borrador: no se lee nada hasta aprobar una receta. */
  async create(ctx: RequestCtx, input: z.infer<typeof CreateWebChannelSchema>) {
    const tenantId = tenantOf(ctx);
    const url = readableUrl(input.url);
    const site = siteKey(url);
    return this.db.run(tenantId, async (tx) => {
      // De una en una por empresa: dos altas a la vez no crean el mismo sitio con y sin «www.».
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`source_channel:${tenantId}`}, 0))`;
      if (input.competitorId && !(await tx.competitor.count({ where: { id: input.competitorId, archivedAt: null } }))) throw notFound('Competencia no encontrada');
      // También los archivados: conservan su dirección.
      const same = (await tx.sourceChannel.findMany({ where: { scopeKey: '' }, select: { id: true, baseUrl: true, archivedAt: true } })).find((c) => siteOf(c.baseUrl) === site);
      if (same) throw new AppError(409, 'CHANNEL_EXISTS', `Ya hay un canal de ese sitio${same.archivedAt ? ', archivado' : ''}`, { channelId: same.id });
      const created = await tx.sourceChannel.create({
        data: {
          tenantId, name: input.name ?? site, baseUrl: url.origin, type: input.type, status: 'BORRADOR', competitorId: input.competitorId ?? null,
          currency: input.currency ?? null, dailyHour: input.dailyHour, startUrls: [url.toString()],
        },
      });
      const view = await this.detail(tx, ctx, created.id);
      this.db.describe({ entityId: created.id, before: null, after: { name: view.name, baseUrl: created.baseUrl, type: created.type, competitorId: created.competitorId, dailyHour: created.dailyHour } });
      return view;
    });
  }

  /** Pausar corta también la lectura que esté en marcha: el trabajador lo ve en unos segundos. */
  async update(ctx: RequestCtx, id: string, input: z.infer<typeof UpdateChannelSchema>) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM source_channel WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.find(tx, id, input.archived === false);
      const reading = input.status !== undefined || input.dailyHour !== undefined;
      if (reading && !READABLE.type.in.some((t) => t === before.type)) throw conflict('CHANNEL_NOT_COLLECTED', 'Este canal se anota a mano: no tiene lectura diaria');
      let status: 'ACTIVO' | 'PAUSADO' | undefined = input.status;
      if (status === 'ACTIVO') {
        if (before.strategies.length === 0) throw conflict('NO_APPROVED_RECIPE', 'El canal no tiene una receta aprobada y activa');
        // Ya se está leyendo, aunque con errores: eso lo decide la próxima lectura.
        if (before.status === 'CON_ERROR') status = undefined;
      }
      await tx.sourceChannel.update({ where: { id }, data: { ...(status ? { status } : {}), ...(input.dailyHour !== undefined ? { dailyHour: input.dailyHour } : {}), ...(input.archived === false ? { archivedAt: null } : {}) } });
      if (before.archivedAt) await this.runs.refreshCompetitorHealth(tx, before.competitorId);
      const after = await this.detail(tx, ctx, id);
      this.db.describe({ entityId: id, before: ChannelsService.audited(channelView(before), before.dailyHour), after: ChannelsService.audited(after, after.dailyHour) });
      return after;
    });
  }

  /**
   * Deja de leerse y sale de las listas; sus ofertas no se tocan. La lectura que esté en
   * marcha se cierra como cancelada en la misma transacción: su trabajador ya no puede
   * escribir y para. Se recupera con `archived: false`, tal como estaba.
   */
  async archive(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      // Primero la lectura y después el canal: el mismo orden que al terminarla.
      await this.runs.cancelOpen(tx, tenantOf(ctx), id);
      await tx.$queryRaw`SELECT 1 FROM source_channel WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.find(tx, id);
      const after = await tx.sourceChannel.update({ where: { id }, data: { archivedAt: new Date() }, include: channelInclude });
      await this.runs.refreshCompetitorHealth(tx, before.competitorId);
      this.db.describe({ entityId: id, before: ChannelsService.audited(channelView(before), before.dailyHour), after: ChannelsService.audited(channelView(after), after.dailyHour) });
      return { ok: true as const };
    });
  }

  private static audited({ status, archivedAt }: { status: string; archivedAt: string | null }, dailyHour: number | null) {
    return { status, dailyHour, archivedAt };
  }

  private async find(tx: TenantTx, id: string, archived = false): Promise<Row> {
    const row = await tx.sourceChannel.findFirst({ where: { id, ...(archived ? {} : { archivedAt: null }) }, include });
    if (!row) throw notFound('Canal no encontrado');
    return row;
  }

  private async detail(tx: TenantTx, ctx: RequestCtx, id: string) {
    const row = await this.find(tx, id, true);
    const [recipe] = row.strategies;
    return {
      ...(await this.views(tx, ctx, [row]))[0],
      recipe: recipe && ctx.permissions.has('estrategias.ver') ? { ...recipe, approvedAt: recipe.approvedAt?.toISOString() ?? null } : null,
    };
  }

  private async views(tx: TenantTx, ctx: RequestCtx, rows: Row[], now = new Date()) {
    const channelId = { in: rows.map((r) => r.id) };
    const today = await tx.scrapeRun.findMany({ where: { channelId, scheduledFor: toDay(todayIn(DEFAULT_TZ, now)) }, select: { channelId: true } });
    const done = new Set(today.map((r) => r.channelId));
    const success = await tx.scrapeRun.groupBy({ by: ['channelId'], where: { channelId, status: 'COMPLETADA', itemsExtracted: { gt: 0 } }, _max: { endedAt: true } });
    const pending = ctx.permissions.has('estrategias.ver')
      ? new Set((await tx.strategy.findMany({ where: { channelId, ...PENDING_RECIPE }, select: { channelId: true } })).map((s) => s.channelId))
      : null;
    const open = rows.flatMap((r) => r.runs.filter((run) => run.status === 'EN_CURSO').map((run) => taskKey(run.id)));
    const queued = new Set((await tx.backgroundTask.findMany({ where: { idempotencyKey: { in: open }, status: 'QUEUED' }, select: { idempotencyKey: true } })).map((t) => t.idempotencyKey));
    return rows.map((c) => {
      const [run] = c.runs;
      const ready = c.archivedAt === null && c.strategies.length > 0 && READABLE.status.in.some((s) => s === c.status) && READABLE.type.in.some((t) => t === c.type);
      return {
        ...channelView(c),
        dailyHour: c.dailyHour,
        method: c.method as string | null,
        recipeVersion: c.strategies[0]?.version ?? null,
        recipePending: pending && pending.has(c.id),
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
