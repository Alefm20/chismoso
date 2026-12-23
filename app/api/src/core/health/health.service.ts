import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantDb } from '../prisma/tenant-db.js';
import { collectionFreshness, STALE_AFTER_HOURS } from './collection-freshness.js';
import type { HealthDetails } from './health.schemas.js';

// pg-boss anota cron_on cada 30 s mientras el trabajador vive; 2 minutos son 4 fallos seguidos.
const WORKER_SILENT_SECONDS = 120;

@Injectable()
export class HealthService {
  constructor(
    private readonly db: TenantDb,
    private readonly prisma: PrismaService,
  ) {}

  async details(tenantId: string): Promise<HealthDetails> {
    const [worker, collection] = await Promise.all([this.worker(), this.collection(tenantId)]);
    const ok = worker.status === 'up' && collection.status !== 'late';
    return { status: ok ? 'ok' : 'degraded', db: 'up', worker, collection };
  }

  /** Solo el trabajador arranca pg-boss. Sin empresa: el esquema pgboss es de chismoso_api. */
  async worker(): Promise<HealthDetails['worker']> {
    const unknown = { status: 'unknown' as const, lastSeenAt: null };
    const [{ installed }] = await this.prisma.$queryRaw<{ installed: boolean }[]>`SELECT to_regclass('pgboss.version') IS NOT NULL AS installed`;
    if (!installed) return unknown;
    // La antigüedad la mide la base: los relojes de los dos procesos no cuentan.
    const [beat] = await this.prisma.$queryRaw<{ lastSeenAt: Date | null; age: number | null }[]>`
      SELECT cron_on AS "lastSeenAt", extract(epoch FROM now() - cron_on)::float8 AS age FROM pgboss.version`;
    if (!beat?.lastSeenAt || beat.age === null) return unknown;
    return { status: beat.age <= WORKER_SILENT_SECONDS ? 'up' : 'down', lastSeenAt: beat.lastSeenAt };
  }

  private async collection(tenantId: string): Promise<HealthDetails['collection']> {
    return this.db.run(tenantId, async (tx) => {
      const { status, dailyChannels, lastSuccessAt } = await collectionFreshness(tx);
      const lastRun = await tx.scrapeRun.findFirst({ orderBy: { startedAt: 'desc' }, select: { status: true, startedAt: true, endedAt: true } });
      return { status, dailyChannels, staleAfterHours: STALE_AFTER_HOURS, lastSuccessAt, lastRun };
    });
  }
}
