import { describe, expect, it, vi } from 'vitest';
import { DiscoveryWorkerService } from './discovery-worker.service.js';

// AC14 (DEC-103): con la parada activa el worker de descubrimiento no procesa runs.
function setup(pausedSeq: boolean[]) {
  const run = { id: 'r1', sourceId: 's1', source: { name: 'Fuente sin conector', path: 'PORTAL' }, searchDefinition: { purpose: null }, paramsSnapshot: null };
  const prisma = { discoveryRun: { findMany: vi.fn().mockResolvedValue([run, { ...run, id: 'r2' }]) } };
  const definitions = { markNoConnector: vi.fn().mockResolvedValue(undefined), reportRunResult: vi.fn() };
  const settings = { pausedByKillSwitch: vi.fn().mockImplementation(() => Promise.resolve(pausedSeq.shift() ?? false)) };
  const service = new DiscoveryWorkerService(prisma as never, {} as never, definitions as never, {} as never, {} as never, settings as never);
  return { prisma, definitions, settings, service };
}

describe('DiscoveryWorkerService · parada de emergencia', () => {
  it('con la parada activa no lee ni toca ningún run (siguen abiertos, sin marcar fallo)', async () => {
    const { service, prisma, definitions, settings } = setup([true]);
    await service.processPendingRuns();
    expect(settings.pausedByKillSwitch).toHaveBeenCalledWith('discovery-worker');
    expect(prisma.discoveryRun.findMany).not.toHaveBeenCalled();
    expect(definitions.markNoConnector).not.toHaveBeenCalled();
    expect(definitions.reportRunResult).not.toHaveBeenCalled();
  });

  it('la parada a mitad del lote: el primer run se procesa y el resto queda intacto', async () => {
    const { service, definitions } = setup([false, false, true]);
    await service.processPendingRuns();
    expect(definitions.markNoConnector).toHaveBeenCalledTimes(1);
  });

  it('sin parada procesa todos (control)', async () => {
    const { service, definitions } = setup([]);
    await service.processPendingRuns();
    expect(definitions.markNoConnector).toHaveBeenCalledTimes(2);
  });
});

describe('DiscoveryWorkerService · sin solapamiento entre ticks', () => {
  it('un tick no empieza mientras el anterior sigue procesando (no duplica el mismo run)', async () => {
    const { service, prisma, definitions } = setup([]);
    let release!: () => void;
    definitions.markNoConnector.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const first = service.processPendingRuns();
    await vi.waitFor(() => expect(definitions.markNoConnector).toHaveBeenCalledTimes(1));
    await service.processPendingRuns(); // tick solapado: no hace nada
    expect(prisma.discoveryRun.findMany).toHaveBeenCalledTimes(1);
    release();
    await first;
    await service.processPendingRuns(); // terminado el anterior, vuelve a procesar
    expect(prisma.discoveryRun.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('DiscoveryWorkerService · búsqueda de empresas', () => {
  const companyRun = {
    id: 'c1',
    sourceId: 's1',
    searchDefinitionId: 'd1',
    source: { name: 'OpenStreetMap', path: 'OSM' },
    searchDefinition: { purpose: null },
    paramsSnapshot: { terms: ['clinicas'], zones: ['Ciudad de México'], filters: { kind: 'companies', limit: 10 } },
  };

  it('parada a mitad de una búsqueda larga: el run queda abierto, sin resultado ni fallo', async () => {
    const { SearchStoppedError } = await import('./connectors/companies/types.js');
    const osm = await import('./connectors/companies/osm.js');
    const search = vi.spyOn(osm.osmCompanyConnector, 'search').mockRejectedValue(new SearchStoppedError());
    const prisma = { discoveryRun: { findMany: vi.fn().mockResolvedValue([companyRun]) } };
    const definitions = { markNoConnector: vi.fn(), reportRunResult: vi.fn() };
    const settings = { pausedByKillSwitch: vi.fn().mockResolvedValue(false) };
    const service = new DiscoveryWorkerService(prisma as never, {} as never, definitions as never, {} as never, {} as never, settings as never);
    await service.processPendingRuns();
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ shouldStop: expect.any(Function), onWarning: expect.any(Function) }));
    expect(definitions.reportRunResult).not.toHaveBeenCalled();
    search.mockRestore();
  });

  it('los avisos del conector se guardan en el run, que queda COMPLETED', async () => {
    const osm = await import('./connectors/companies/osm.js');
    const search = vi.spyOn(osm.osmCompanyConnector, 'search').mockImplementation(async (params) => {
      params.onWarning?.('Clínicas (subzona 2/9): 502');
      return [];
    });
    const prisma = { discoveryRun: { findMany: vi.fn().mockResolvedValue([companyRun]) } };
    const definitions = { markNoConnector: vi.fn(), reportRunResult: vi.fn() };
    const settings = { pausedByKillSwitch: vi.fn().mockResolvedValue(false) };
    const service = new DiscoveryWorkerService(prisma as never, {} as never, definitions as never, {} as never, {} as never, settings as never);
    await service.processPendingRuns();
    expect(definitions.reportRunResult).toHaveBeenCalledWith('c1', expect.objectContaining({ errors: { warnings: ['Clínicas (subzona 2/9): 502'] }, finished: true }));
    expect(definitions.reportRunResult.mock.calls[0][1].errorCount ?? 0).toBe(0);
    search.mockRestore();
  });
});
