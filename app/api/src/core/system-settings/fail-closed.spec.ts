import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { SearchDefinitionsService } from '../../modules/search-definitions/search-definitions.service.js';
import { CompanyTargetsService } from '../../modules/company-targets/company-targets.service.js';
import { CompanyEnrichmentService } from '../../modules/company-enrichment/company-enrichment.service.js';
import { CompanySearchesService } from '../../modules/company-searches/company-searches.service.js';
import { DiscoveryWorkerService } from '../../modules/sources/discovery-worker.service.js';
import { SearchSchedulerService } from '../../modules/sources/search-scheduler.service.js';
import { ProposalsService } from '../../modules/assistant/proposals/proposals.service.js';
import { SystemSettingsService } from './system-settings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

// AC14 fail-closed: la parada de emergencia no puede quedar desactivada en silencio
// por un proveedor ausente. Si falta SystemSettingsService, Nest no arranca.
const GUARDED = [SearchDefinitionsService, CompanyTargetsService, CompanyEnrichmentService, CompanySearchesService, DiscoveryWorkerService, SearchSchedulerService, ProposalsService];

describe('SystemSettingsService es dependencia obligatoria (fail-closed)', () => {
  it.each(GUARDED.map((c) => [c.name, c]))('%s: no es @Optional', (_name, cls) => {
    const types = Reflect.getMetadata('design:paramtypes', cls) as unknown[];
    const optional = (Reflect.getMetadata('optional:paramtypes', cls) ?? []) as number[];
    const index = types.indexOf(SystemSettingsService);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(optional).not.toContain(index);
  });

  it('sin proveedor de SystemSettingsService el módulo no compila', async () => {
    await expect(
      Test.createTestingModule({
        providers: [SearchSchedulerService, { provide: PrismaService, useValue: {} }, { provide: SearchDefinitionsService, useValue: {} }],
      }).compile(),
    ).rejects.toThrow(/SystemSettingsService/);
  });
});
