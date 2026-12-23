import { Logger } from '@nestjs/common';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CompanyEnrichmentService } from './company-enrichment.service.js';
import { EnrichmentWorkerService } from './enrichment-worker.service.js';

// I-D: RUNNING colgado se mide desde BackgroundTask.startedAt; los QUEUED no caducan por antigüedad.
beforeAll(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

const minAgo = (m: number) => new Date(Date.now() - m * 60_000);

function setup(rows: { id: string; status: 'RUNNING' | 'QUEUED'; mode: 'SCRAPER' | 'AGENT'; createdAt: Date; startedAt: Date | null }[]) {
  const prisma = {
    companyEnrichment: {
      findMany: vi.fn().mockImplementation(({ where }) =>
        Promise.resolve(
          rows
            .filter((r) => (typeof where.status === 'string' ? r.status === where.status : where.status.in.includes(r.status)))
            .map((r) => ({ ...r, taskId: `task-${r.id}`, task: { startedAt: r.startedAt } })),
        ),
      ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const tasks = { markStatus: vi.fn() };
  const service = new CompanyEnrichmentService(prisma as never, {} as never, tasks as never, {} as never, {} as never);
  const failed = () => prisma.companyEnrichment.updateMany.mock.calls.map((c) => c[0].where.id);
  return { service, failed };
}

describe('failStale · RUNNING desde startedAt', () => {
  it('SCRAPER: 15 min desde startedAt (no desde createdAt)', async () => {
    const { service, failed } = setup([
      { id: 'viejo-creado-reciente-iniciado', status: 'RUNNING', mode: 'SCRAPER', createdAt: minAgo(60), startedAt: minAgo(2) },
      { id: 'colgado', status: 'RUNNING', mode: 'SCRAPER', createdAt: minAgo(60), startedAt: minAgo(20) },
    ]);
    await service.failStale();
    expect(failed()).toEqual(['colgado']);
  });

  it('AGENT: AGENT_TIMEOUT_MS + margen (20 min en curso no es colgado; 30 sí)', async () => {
    const { service, failed } = setup([
      { id: 'a20', status: 'RUNNING', mode: 'AGENT', createdAt: minAgo(90), startedAt: minAgo(12) },
      { id: 'a30', status: 'RUNNING', mode: 'AGENT', createdAt: minAgo(90), startedAt: minAgo(30) },
    ]);
    await service.failStale();
    expect(failed()).toEqual(['a30']);
  });

  it('los QUEUED antiguos no se marcan colgados', async () => {
    const { service, failed } = setup([{ id: 'q', status: 'QUEUED', mode: 'SCRAPER', createdAt: minAgo(120), startedAt: null }]);
    await service.failStale();
    expect(failed()).toEqual([]);
  });

  it('failOrphaned (arranque del worker) cierra todos los RUNNING', async () => {
    const { service, failed } = setup([
      { id: 'r', status: 'RUNNING', mode: 'AGENT', createdAt: minAgo(1), startedAt: minAgo(1) },
      { id: 'q', status: 'QUEUED', mode: 'AGENT', createdAt: minAgo(1), startedAt: null },
    ]);
    await service.failOrphaned();
    expect(failed()).toEqual(['r']);
  });

  it('el worker llama a failOrphaned al arrancar', async () => {
    const enrichment = { failOrphaned: vi.fn(), failStale: vi.fn(), processPending: vi.fn() };
    await new EnrichmentWorkerService(enrichment as never).onApplicationBootstrap();
    expect(enrichment.failOrphaned).toHaveBeenCalled();
  });
});
