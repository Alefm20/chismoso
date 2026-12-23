// Informes de mercado guardados. Se crean al confirmar la propuesta del asistente
// (save_market_report); aquí no hay ruta de escritura.
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { type RequestCtx, tenantOf } from '../../core/context/request-context.js';
import { notFound } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { fromDay } from '../fx/exchange-rate.service.js';
import { FigureSchema, type ReportsQuerySchema, SourceSchema } from './study.schemas.js';

const include = { market: { select: { key: true, name: true } } } satisfies Prisma.MarketReportInclude;
type Row = Prisma.MarketReportGetPayload<{ include: typeof include }>;

type Names = Map<string, string | null>;
/** La app no lee la tabla de personas: los nombres salen de esta función, solo de su empresa. */
const memberNames = async (tx: TenantTx): Promise<Names> =>
  new Map((await tx.$queryRaw<{ id: string; name: string | null }[]>`SELECT id, name FROM public.app_tenant_member_users()`).map((r) => [r.id, r.name]));

const summary = (r: Row, names: Names) => ({
  id: r.id, title: r.title, market: r.market, periodFrom: fromDay(r.periodFrom), periodTo: fromDay(r.periodTo),
  createdBy: r.createdBy as string, author: (r.userId && names.get(r.userId)) || null, createdAt: r.createdAt.toISOString(),
});
/** Lo guardado con otra forma no rompe la ficha: se omite. */
const listOf = <T>(schema: z.ZodType<T>, value: unknown): T[] => (Array.isArray(value) ? value.flatMap((v) => { const r = schema.safeParse(v); return r.success ? [r.data] : []; }) : []);

@Injectable()
export class ReportsService {
  constructor(private readonly db: TenantDb) {}

  list(ctx: RequestCtx, q: z.infer<typeof ReportsQuerySchema>) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      if (q.market && !(await tx.market.findUnique({ where: { key: q.market } }))) throw notFound('Mercado no encontrado');
      const where = { archivedAt: null, ...(q.market ? { market: { key: q.market } } : {}) };
      const total = await tx.marketReport.count({ where });
      const rows = await tx.marketReport.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize });
      const names = await memberNames(tx);
      return { items: rows.map((r) => summary(r, names)), total, page: q.page, pageSize: q.pageSize };
    });
  }

  get(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      const row = await tx.marketReport.findFirst({ where: { id, archivedAt: null }, include });
      if (!row) throw notFound('Informe no encontrado');
      return { ...summary(row, await memberNames(tx)), body: row.body, figures: listOf(FigureSchema, row.figures), sources: listOf(SourceSchema, row.sources) };
    });
  }
}
