import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CompanyTargetsService } from '../../modules/company-targets/company-targets.service.js';
import { CompanyEnrichmentService } from '../../modules/company-enrichment/company-enrichment.service.js';
import { CompanySearchesService } from '../../modules/company-searches/company-searches.service.js';
import { SearchDefinitionsService } from '../../modules/search-definitions/search-definitions.service.js';

// AC14 (DEC-103): las herramientas con efectos del agente/chat (clave plugin)
// comprueban la parada fresca antes de escribir. La persona (web) no queda bloqueada
// por estos servicios: sus propias acciones pasan por la confirmación de propuestas.
const stop = () => vi.fn().mockRejectedValue(new ForbiddenException({ reason: 'kill_switch' }));
const boom = () => vi.fn().mockRejectedValue(new Error('no debía tocarse'));

function untouchedPrisma() {
  return new Proxy({}, { get: () => new Proxy({}, { get: () => boom() }) });
}

describe('herramientas con efectos · parada de emergencia', () => {
  it('create_company_target (plugin): 403 kill_switch antes de crear nada', async () => {
    const settings = { assertEffectsAllowed: stop() };
    const service = new CompanyTargetsService(untouchedPrisma() as never, { record: boom() } as never, {} as never, {} as never, settings as never);
    await expect(service.create({ companyId: '00000000-0000-4000-8000-000000000001', priority: 0 } as never, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(settings.assertEffectsAllowed).toHaveBeenCalledWith('company_target.create', { type: 'AGENT', id: 'plugin' });
  });

  it('enrich_company y enriquecimiento en lote (plugin): 403 antes de encolar', async () => {
    const settings = { assertEffectsAllowed: stop() };
    const service = new CompanyEnrichmentService(untouchedPrisma() as never, { record: boom() } as never, {} as never, {} as never, settings as never);
    await expect(service.enqueue('c1', 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.enqueueForTargets(['t1'], 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('run_osm_search y búsqueda web del agente (plugin): 403 antes de crear la búsqueda', async () => {
    const settings = { assertEffectsAllowed: stop() };
    const defs = { create: boom(), triggerRuns: boom() };
    const service = new CompanySearchesService(untouchedPrisma() as never, defs as never, settings as never);
    await expect(service.launch({ categories: ['restaurantes'], zone: 'Madrid', relationship: 'CLIENT', limit: 5 } as never, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.launchAgentWeb({ terms: [], zones: [], technologies: [], relationship: 'EMPLOYER' } as never, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(defs.create).not.toHaveBeenCalled();
  });

  it('trigger_search (plugin): 403 antes de abrir ningún run', async () => {
    const settings = { assertEffectsAllowed: stop() };
    const service = new SearchDefinitionsService(untouchedPrisma() as never, { record: boom() } as never, {} as never, settings as never);
    await expect(service.triggerRuns('d1', 'plugin', 'AGENT')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('la persona (web) no se bloquea en estos servicios: ni se consulta la parada', async () => {
    const settings = { assertEffectsAllowed: vi.fn().mockResolvedValue(undefined) };
    const service = new CompanyEnrichmentService({ company: { findUnique: vi.fn().mockResolvedValue(null) } } as never, {} as never, {} as never, {} as never, settings as never);
    await expect(service.enqueue('c1', 'web')).rejects.toThrow('company not found');
    expect(settings.assertEffectsAllowed).not.toHaveBeenCalled();
  });
});
