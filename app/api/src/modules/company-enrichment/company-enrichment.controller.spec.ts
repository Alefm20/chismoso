import { Logger } from '@nestjs/common';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CompanyEnrichmentController } from './company-enrichment.controller.js';
import { enrichCompanySchema } from './company-enrichment.schemas.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';

beforeAll(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

describe('POST /companies/:id/enrich · body { mode }', () => {
  const pipe = new ZodValidationPipe(enrichCompanySchema);

  it('sin body o vacío = SCRAPER (no rompe consumidores)', () => {
    expect(pipe.transform(undefined)).toEqual({ mode: 'SCRAPER' });
    expect(pipe.transform({})).toEqual({ mode: 'SCRAPER' });
  });

  it('acepta AGENT y rechaza modos o campos desconocidos', () => {
    expect(pipe.transform({ mode: 'AGENT' })).toEqual({ mode: 'AGENT' });
    expect(() => pipe.transform({ mode: 'LLM' })).toThrow();
    expect(() => pipe.transform({ mode: 'AGENT', x: 1 })).toThrow();
  });

  it('el controlador pasa el modo al servicio', async () => {
    const service = { enqueue: vi.fn().mockResolvedValue({ id: 'e1' }) };
    const controller = new CompanyEnrichmentController(service as never);
    await controller.enrich('c1', { mode: 'AGENT' }, { client: 'web' } as never);
    expect(service.enqueue).toHaveBeenCalledWith('c1', 'web', 'AGENT');
  });
});
