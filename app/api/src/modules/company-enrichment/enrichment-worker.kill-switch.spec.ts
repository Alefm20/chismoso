import { describe, expect, it, vi } from 'vitest';
import { CompanyEnrichmentService } from './company-enrichment.service.js';
import { EnrichmentWorkerService } from './enrichment-worker.service.js';

// AC14 (DEC-103): con la parada activa el worker no reclama ni procesa nada.
function setup(paused: boolean) {
  const prisma = {
    companyEnrichment: {
      findMany: vi.fn().mockResolvedValue([{ id: 'e1' }]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
  };
  const settings = { pausedByKillSwitch: vi.fn().mockResolvedValue(paused) };
  const tasks = { markStatus: vi.fn() };
  const service = new CompanyEnrichmentService(prisma as never, { record: vi.fn() } as never, tasks as never, {} as never, settings as never);
  vi.spyOn(service, 'failStale').mockResolvedValue(undefined as never);
  return { prisma, settings, tasks, service };
}

describe('CompanyEnrichmentService.processPending · parada de emergencia', () => {
  it('con la parada activa: no consulta ni reclama, no marca la tarea y devuelve 0 (los QUEUED siguen QUEUED)', async () => {
    const { service, prisma, tasks, settings } = setup(true);
    expect(await service.processPending()).toBe(0);
    expect(settings.pausedByKillSwitch).toHaveBeenCalledWith('enrichment-worker');
    expect(prisma.companyEnrichment.updateMany).not.toHaveBeenCalled();
    expect(tasks.markStatus).not.toHaveBeenCalled();
  });

  it('process(id) suelto también comprueba la parada antes de reclamar', async () => {
    const { service, prisma } = setup(true);
    expect(await service.process('e1')).toBe(false);
    expect(prisma.companyEnrichment.updateMany).not.toHaveBeenCalled();
  });

  it('sin parada reclama y procesa (control)', async () => {
    const { service, prisma } = setup(false);
    prisma.companyEnrichment.findUniqueOrThrow.mockResolvedValue({ id: 'e1', taskId: 't', companyId: 'c', company: { website: null, domain: null } });
    prisma.companyEnrichment.update.mockResolvedValue({});
    expect(await service.processPending()).toBe(1);
    expect(prisma.companyEnrichment.updateMany).toHaveBeenCalled();
  });
});

describe('EnrichmentWorkerService', () => {
  it('el tick delega en processPending', async () => {
    const enrichment = { processPending: vi.fn().mockResolvedValue(0), failStale: vi.fn() };
    await new EnrichmentWorkerService(enrichment as never).tick();
    expect(enrichment.processPending).toHaveBeenCalled();
  });
});
