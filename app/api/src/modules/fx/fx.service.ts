// Pantallas de tasas: listado, alta, corrección, importación y uso por empresa.
// Las tasas son globales y solo las escribe la empresa principal con
// tasas.editar; las demás solo eligen su uso. Todo pasa por TenantDb: las
// escrituras van en la transacción del interceptor de auditoría y dejan su
// AuditEvent con db.describe().
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma, type RateUsage } from '../../generated/prisma/client.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { conflict, forbidden, notFound, unprocessable } from '../../core/errors/app-error.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { DEFAULT_TZ, ExchangeRateService, fromDay, toDay, todayIn } from './exchange-rate.service.js';
import { asGlobalAdmin } from '../../core/context/global-admin.js';
import { parseRatesFile, type ParsedRow } from './fx-import.js';
import { syncRateNotices } from './stale-rates.js';
import { cupOriginError, dateRangeError, oppositeError } from './fx-rules.js';
import { USAGES, type CreateRateSchema, type ImportRatesSchema, type ImportRow, type RatesQuerySchema } from './fx.schemas.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RateRow = { id: string; from: string; to: string; rate: Prisma.Decimal; date: Date; series: { key: string } };
const view = (r: RateRow) => ({ id: r.id, seriesKey: r.series.key, from: r.from, to: r.to, rate: new Prisma.Decimal(r.rate).toFixed(4), date: fromDay(r.date) });
/** Tasa vigente ese día antes de guardar la nueva: la misma fecha si ya la tiene, o la última anterior. */
export type PreviousRate = { id: string; rate: string; date: string };
export type SavedRate = { rate: ReturnType<typeof view>; previous: PreviousRate | null; seriesName: string };
const AUDIT_MAX_ROWS = 200;
const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

@Injectable()
export class FxService {
  constructor(
    private readonly db: TenantDb,
    private readonly fx: ExchangeRateService,
  ) {}

  private async seriesOr422(tx: TenantTx, key: string) {
    const s = await tx.exchangeRateSeries.findUnique({ where: { key } });
    if (!s || s.archivedAt) throw unprocessable('FX_NO_SERIES', `La serie ${key} no existe o está archivada`);
    return s;
  }

  /** Solo la empresa principal alimenta las series globales (la base lo repite con un trigger). */
  private async assertPrincipal(tx: TenantTx, tenantId: string) {
    const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { isPrincipal: true } });
    if (!t?.isPrincipal) throw forbidden('FX_PRINCIPAL_ONLY', 'Solo la empresa principal registra tasas; la tuya elige qué serie usa');
  }

  /**
   * Pone en fila las escrituras de una serie hasta el final de la transacción. Va
   * ANTES de leer sus tasas: así cada carga ve las que confirmó la anterior.
   */
  private async lockSeries(tx: TenantTx, seriesId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`tasas:${seriesId}`}, 0))`;
  }

  /** Hoy en la zona de negocio del tenant (tenant.timezone, por defecto America/Havana). */
  private async todayOf(tx: TenantTx, tenantId: string) {
    const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } });
    const timezone = t?.timezone || DEFAULT_TZ;
    return { date: todayIn(timezone), timezone };
  }

  today(tenantId: string) {
    return this.db.run(tenantId, (tx) => this.todayOf(tx, tenantId));
  }

  listSeries(tenantId: string) {
    return this.db.run(tenantId, (tx) =>
      tx.exchangeRateSeries.findMany({ where: { archivedAt: null }, orderBy: { key: 'asc' }, select: { key: true, name: true } }),
    );
  }

  listRates(tenantId: string, q: z.infer<typeof RatesQuerySchema>) {
    return this.db.run(tenantId, async (tx) => {
      const where: Prisma.ExchangeRateWhereInput = {
        archivedAt: null,
        ...(q.series ? { series: { key: q.series } } : {}),
        ...(q.from ? { from: q.from } : {}),
        ...(q.to ? { to: q.to } : {}),
        ...(q.desde || q.hasta ? { date: { ...(q.desde ? { gte: toDay(q.desde) } : {}), ...(q.hasta ? { lte: toDay(q.hasta) } : {}) } } : {}),
      };
      const [items, total] = await Promise.all([
        tx.exchangeRate.findMany({
          where,
          orderBy: [{ date: 'desc' }, { from: 'asc' }, { to: 'asc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          include: { series: { select: { key: true } } },
        }),
        tx.exchangeRate.count({ where }),
      ]);
      return { items: items.map(view), total, page: q.page, pageSize: q.pageSize };
    });
  }

  async rateAt(tenantId: string, series: string, from: string, to: string, date: string) {
    const hit = await this.db.run(tenantId, (tx) => this.fx.rateAt(series, from, to, date, tx));
    if (!hit) throw unprocessable('FX_NO_RATE', `No hay tasa ${from}→${to} en ${series} con fecha ≤ ${date}`);
    return hit;
  }

  convert(tenantId: string, q: { amount: string; from: string; to: string; date: string; usage?: RateUsage; series?: string }) {
    return this.db.run(tenantId, (tx) =>
      this.fx.convert({ amount: q.amount, from: q.from, to: q.to, date: q.date, usage: q.usage, seriesKey: q.series }, tx),
    );
  }

  async createRate(tenantId: string, input: z.infer<typeof CreateRateSchema>) {
    return this.db.run(tenantId, async (tx) => {
      await this.assertPrincipal(tx, tenantId);
      const invalid = dateRangeError(input.date) ?? cupOriginError(input.from, input.to);
      if (invalid) throw unprocessable(...invalid);
      const series = await this.seriesOr422(tx, input.seriesKey);
      await this.lockSeries(tx, series.id);
      const date = toDay(input.date);
      const dup = await tx.exchangeRate.findUnique({ where: { seriesId_from_to_date: { seriesId: series.id, from: input.from, to: input.to, date } } });
      if (dup) throw conflict('FX_RATE_EXISTS', `Ya hay una tasa ${input.from}→${input.to} de ${series.key} para ${input.date}; corrígela`);
      if (input.to !== 'CUP') {
        const opposite = await tx.exchangeRate.findFirst({ where: { seriesId: series.id, from: input.to, to: input.from, archivedAt: null }, select: { id: true } });
        if (opposite) throw conflict(...oppositeError(series.key, input.from, input.to));
      }
      // Si algo escribiera sin el bloqueo de la serie, la clave única decide y respondemos igual que el pre-chequeo.
      const row = await asGlobalAdmin(tx, (t) => t.exchangeRate
        .create({ data: { seriesId: series.id, from: input.from, to: input.to, date, rate: input.rate }, include: { series: { select: { key: true } } } })
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) throw conflict('FX_RATE_EXISTS', `Ya hay una tasa ${input.from}→${input.to} de ${series.key} para ${input.date}; corrígela`);
          throw e;
        }));
      const v = view(row);
      await syncRateNotices(tx, tenantId);
      this.db.describe({ entityType: 'exchange_rate', entityId: row.id, before: null, after: v });
      return v;
    });
  }

  /**
   * Registra la tasa de un día o corrige la que ya tiene, con las mismas reglas que
   * createRate y updateRate. Con `expected` (la anterior que vio quien confirma), si ya
   * no es esa no guarda nada: la serie queda en espera desde antes de leerla.
   */
  async saveRate(tenantId: string, input: z.infer<typeof CreateRateSchema>, expected?: PreviousRate | null): Promise<SavedRate> {
    return this.db.run(tenantId, async (tx) => {
      await this.assertPrincipal(tx, tenantId);
      const series = await this.seriesOr422(tx, input.seriesKey);
      await this.lockSeries(tx, series.id);
      const row = await tx.exchangeRate.findFirst({
        where: { seriesId: series.id, from: input.from, to: input.to, date: { lte: toDay(input.date) }, archivedAt: null },
        orderBy: { date: 'desc' },
      });
      const previous = row && { id: row.id, rate: row.rate.toFixed(4), date: fromDay(row.date) };
      if (expected !== undefined && (previous?.id !== expected?.id || previous?.rate !== expected?.rate || previous?.date !== expected?.date)) {
        const text = (r: PreviousRate | null) => (r ? `${r.rate} del ${r.date}` : 'ninguna');
        throw conflict('FX_RATE_CHANGED', `La tasa anterior cambió desde que se propuso: era ${text(expected)} y ahora es ${text(previous)}. No se guardó nada: pídela otra vez`);
      }
      if (previous?.date === input.date && new Prisma.Decimal(previous.rate).equals(input.rate)) {
        throw conflict('FX_RATE_SAME', `La tasa ${input.from}→${input.to} de ${series.key} para ${input.date} ya es ${previous.rate}`);
      }
      const rate = previous?.date === input.date ? await this.updateRate(tenantId, previous.id, input.rate) : await this.createRate(tenantId, input);
      return { rate, previous, seriesName: series.name };
    });
  }

  async updateRate(tenantId: string, id: string, rate: string) {
    if (!UUID_RE.test(id)) throw notFound();
    return this.db.run(tenantId, async (tx) => {
      await this.assertPrincipal(tx, tenantId);
      const found = await tx.exchangeRate.findUnique({ where: { id }, select: { seriesId: true } });
      if (!found) throw notFound('Tasa no encontrada');
      await this.lockSeries(tx, found.seriesId);
      const before = await tx.exchangeRate.findUnique({ where: { id }, include: { series: { select: { key: true, archivedAt: true } } } });
      if (!before || before.archivedAt) throw notFound('Tasa no encontrada');
      if (before.series.archivedAt) throw unprocessable('FX_NO_SERIES', `La serie ${before.series.key} está archivada`);
      const row = await asGlobalAdmin(tx, (t) => t.exchangeRate.update({ where: { id }, data: { rate }, include: { series: { select: { key: true } } } }));
      const v = view(row);
      this.db.describe({ entityType: 'exchange_rate', entityId: id, before: view(before), after: v });
      return v;
    });
  }

  /** Tasas que ya tiene la serie en el intervalo del archivo, en una sola consulta. */
  private async existingRates(tx: TenantTx, seriesId: string, parsed: ParsedRow[]): Promise<Map<string, string>> {
    const ok = parsed.filter((p) => p.ok);
    if (ok.length === 0) return new Map();
    const days = ok.map((p) => p.date!).sort();
    const found = await tx.exchangeRate.findMany({
      where: { seriesId, date: { gte: toDay(days[0]), lte: toDay(days[days.length - 1]) } },
      select: { from: true, to: true, date: true, rate: true },
    });
    return new Map(found.map((r) => [`${r.from}|${r.to}|${fromDay(r.date)}`, r.rate.toFixed(4)]));
  }

  /** Sentidos («EUR|USD») en los que la serie ya tiene tasas. */
  private async storedDirections(tx: TenantTx, seriesId: string): Promise<Set<string>> {
    const found = await tx.exchangeRate.groupBy({ by: ['from', 'to'], where: { seriesId, archivedAt: null } });
    return new Set(found.map((r) => `${r.from}|${r.to}`));
  }

  async importRates(tenantId: string, input: z.infer<typeof ImportRatesSchema>) {
    return this.db.run(tenantId, async (tx) => {
      // Antes de abrir el archivo: quien no puede escribir no hace trabajar al lector.
      await this.assertPrincipal(tx, tenantId);
      const series = await this.seriesOr422(tx, input.seriesKey);
      const parsed = await parseRatesFile(input.format, input.content);
      if (!input.dryRun) await this.lockSeries(tx, series.id);
      const existing = await this.existingRates(tx, series.id, parsed);
      const stored = await this.storedDirections(tx, series.id);
      const inFile = new Set(parsed.filter((p) => p.ok).map((p) => `${p.from}|${p.to}`));
      const seen = new Set<string>();
      const rows: ImportRow[] = [];
      for (const p of parsed) {
        const { ok, ...cells } = p;
        const rest = { ...cells, storedRate: null };
        if (!ok) {
          rows.push({ ...rest, status: 'ERROR' });
          continue;
        }
        const own = `${p.from}|${p.to}`;
        const opposite = `${p.to}|${p.from}`;
        if (p.to !== 'CUP' && stored.has(opposite)) {
          const [errorCode, error] = oppositeError(series.key, p.from!, p.to!);
          rows.push({ ...rest, status: 'ERROR', errorCode, error });
          continue;
        }
        if (inFile.has(opposite) && !stored.has(own)) {
          rows.push({ ...rest, status: 'ERROR', errorCode: 'FX_OPPOSITE_DIRECTION', error: `El archivo trae ${p.from}→${p.to} y ${p.to}→${p.from}: deja un solo sentido` });
          continue;
        }
        const k = `${own}|${p.date}`;
        if (seen.has(k)) {
          rows.push({ ...rest, status: 'ERROR', errorCode: 'FX_DUPLICATE_ROW', error: 'Fila repetida en el archivo' });
          continue;
        }
        seen.add(k);
        const storedRate = existing.get(k) ?? null;
        rows.push({ ...rest, storedRate, status: storedRate === null ? 'NUEVA' : 'EXISTE' });
      }
      const fresh = rows.filter((r) => r.status === 'NUEVA');
      let created = 0;
      if (!input.dryRun && fresh.length > 0) {
        // Sin skipDuplicates: con la serie bloqueada no hay repetidas, y callarlas falsearía rows y la auditoría.
        const res = await asGlobalAdmin(tx, (t) =>
          t.exchangeRate.createMany({
            data: fresh.map((r) => ({ seriesId: series.id, from: r.from!, to: r.to!, date: toDay(r.date!), rate: r.rate! })),
          }),
        );
        created = res.count;
        await syncRateNotices(tx, tenantId);
      }
      const result = {
        dryRun: input.dryRun,
        rows,
        created,
        skipped: rows.filter((r) => r.status === 'EXISTE').length,
        errors: rows.filter((r) => r.status === 'ERROR').length,
      };
      if (input.dryRun) this.db.describe({ skip: true });
      else {
        const list = fresh.map((r) => ({ date: r.date!, from: r.from!, to: r.to!, rate: r.rate! }));
        this.db.describe({
          entityType: 'exchange_rate_series',
          entityId: series.id,
          before: null,
          after: {
            seriesKey: series.key,
            created: result.created,
            skipped: result.skipped,
            errors: result.errors,
            total: list.length,
            rates: list.slice(0, AUDIT_MAX_ROWS),
            truncated: list.length > AUDIT_MAX_ROWS,
          },
        });
      }
      return result;
    });
  }

  listUsage(tenantId: string) {
    return this.db.run(tenantId, async (tx) => {
      const { date: today } = await this.todayOf(tx, tenantId);
      const usages = await tx.tenantRateUsage.findMany({ where: { archivedAt: null }, include: { series: { select: { key: true, name: true } } } });
      return Promise.all(
        USAGES.map(async (usage) => {
          const u = usages.find((x) => x.usage === usage);
          const current = u ? await this.fx.rateAt(u.series.key, 'USD', 'CUP', today, tx) : null;
          return { usage, seriesKey: u?.series.key ?? null, seriesName: u?.series.name ?? null, current };
        }),
      );
    });
  }

  async setUsage(tenantId: string, usage: RateUsage, seriesKey: string) {
    return this.db.run(tenantId, async (tx) => {
      const series = await this.seriesOr422(tx, seriesKey);
      const before = await tx.tenantRateUsage.findUnique({ where: { tenantId_usage: { tenantId, usage } }, include: { series: { select: { key: true } } } });
      const row = await tx.tenantRateUsage.upsert({
        where: { tenantId_usage: { tenantId, usage } },
        update: { seriesId: series.id, archivedAt: null },
        create: { tenantId, usage, seriesId: series.id },
      });
      await syncRateNotices(tx, tenantId);
      const after = { usage, seriesKey: series.key };
      this.db.describe({ entityType: 'tenant_rate_usage', entityId: row.id, before: before ? { usage, seriesKey: before.series.key } : null, after });
      const { date: today } = await this.todayOf(tx, tenantId);
      const current = await this.fx.rateAt(series.key, 'USD', 'CUP', today, tx);
      return { usage, seriesKey: series.key, seriesName: series.name, current };
    });
  }
}
