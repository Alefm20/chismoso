import { describe, expect, it, vi } from 'vitest';
import { OpportunitiesService } from './opportunities.service.js';
import { createManualOpportunitySchema } from './opportunities.schemas.js';
import { manualOfferHash, manualOfferUrl } from './manual-offer.js';

const DESC = 'Buscamos una persona con experiencia en NestJS y PostgreSQL para el equipo de plataforma.';
const base = { title: 'Backend Developer', company: 'Acme', description: DESC };

function setup(existing: unknown = null) {
  const prisma = {
    jobSource: { upsert: vi.fn().mockResolvedValue({ id: 'src-manual' }) },
    jobOpportunity: {
      findFirst: vi.fn().mockResolvedValue(existing),
      create: vi.fn().mockImplementation(async ({ data }) => ({ id: 'op-1', ...data })),
    },
  };
  const audit = { record: vi.fn() };
  const companies = { findOrCreateByNameOrDomain: vi.fn().mockResolvedValue({ id: 'co-1', name: 'Acme' }) };
  const assessments = { create: vi.fn().mockResolvedValue({}) };
  const service = new OpportunitiesService(prisma as never, audit as never, companies as never, assessments as never);
  return { service, prisma, audit, companies, assessments };
}

describe('manualOfferHash', () => {
  it('ignora mayúsculas y espacios repetidos', () => {
    const a = manualOfferHash(base);
    const b = manualOfferHash({ title: '  BACKEND   developer ', description: DESC.toUpperCase().replace(/ /g, '  ') });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  it('cambia si cambia el contenido y no depende de la empresa', () => {
    expect(manualOfferHash(base)).not.toBe(manualOfferHash({ ...base, title: 'Otro' }));
    expect(manualOfferHash(base)).toBe(manualOfferHash({ title: base.title, description: base.description }));
  });
});

describe('createManualOpportunitySchema', () => {
  it('acepta el mínimo y la URL opcional', () => {
    expect(createManualOpportunitySchema.safeParse(base).success).toBe(true);
    expect(createManualOpportunitySchema.safeParse({ ...base, url: 'https://acme.example/jobs/1', location: 'Madrid' }).success).toBe(true);
  });
  it.each([
    ['título vacío', { ...base, title: '' }],
    ['título largo', { ...base, title: 'x'.repeat(201) }],
    ['empresa vacía', { ...base, company: '' }],
    ['descripción corta', { ...base, description: 'corta' }],
    ['descripción enorme', { ...base, description: 'x'.repeat(20001) }],
    ['URL no http', { ...base, url: 'javascript:alert(1)' }],
    ['URL inválida', { ...base, url: 'no es url' }],
  ])('rechaza %s', (_n, body) => {
    expect(createManualOpportunitySchema.safeParse(body).success).toBe(false);
  });
});

describe('OpportunitiesService.createManual', () => {
  it('crea la oferta en la fuente «Añadida a mano» con URL sintética estable si no hay URL', async () => {
    const { service, prisma, companies, audit } = setup();
    const r = await service.createManual(base, 'plugin');
    expect(r.created).toBe(true);
    expect(prisma.jobSource.upsert.mock.calls[0][0].where).toEqual({ name: 'Añadida a mano' });
    expect(companies.findOrCreateByNameOrDomain).toHaveBeenCalledWith({ name: 'Acme' }, 'plugin');
    expect(prisma.jobOpportunity.findFirst.mock.calls[0][0].where).toEqual({ OR: [{ originalUrl: { in: [manualOfferUrl(manualOfferHash(base))] } }, { contentHash: manualOfferHash(base) }] });
    expect(prisma.jobOpportunity.create.mock.calls[0][0].data).toMatchObject({
      sourceId: 'src-manual',
      companyId: 'co-1',
      title: 'Backend Developer',
      description: DESC,
      originalUrl: `manual:${manualOfferHash(base)}`,
      contentHash: manualOfferHash(base),
    });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'opportunity.created_manual', actorType: 'AGENT' }));
  });

  it('usa la URL dada y deduplica por URL: devuelve la existente con created:false', async () => {
    const existing = { id: 'op-old', originalUrl: 'https://acme.example/jobs/1' };
    const { service, prisma } = setup(existing);
    const r = await service.createManual({ ...base, url: 'https://acme.example/jobs/1' }, 'web');
    expect(r).toEqual({ opportunity: existing, created: false });
    expect(prisma.jobOpportunity.findFirst.mock.calls[0][0].where).toEqual({
      OR: [
        { originalUrl: { in: ['https://acme.example/jobs/1', manualOfferUrl(manualOfferHash(base))] } },
        { contentHash: manualOfferHash(base) },
      ],
    });
    expect(prisma.jobOpportunity.create).not.toHaveBeenCalled();
  });

  it('sin URL deduplica por hash del contenido normalizado', async () => {
    const existing = { id: 'op-old' };
    const { service, prisma, companies } = setup(existing);
    const r = await service.createManual({ title: ' BACKEND developer', company: 'Acme S.L.', description: DESC }, 'web');
    expect(r.created).toBe(false);
    expect(prisma.jobOpportunity.findFirst.mock.calls[0][0].where.OR[1]).toEqual({ contentHash: manualOfferHash(base) });
    expect(companies.findOrCreateByNameOrDomain).not.toHaveBeenCalled();
  });

  it('carrera: si el alta choca con la clave única (P2002) relee la existente y devuelve created:false', async () => {
    const { service, prisma } = setup();
    const winner = { id: 'op-winner' };
    prisma.jobOpportunity.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(winner);
    prisma.jobOpportunity.create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
    const r = await service.createManual(base, 'web');
    expect(r).toEqual({ opportunity: winner, created: false });
  });

  it('con URL el alta guarda también contentHash; la colisión P2002 por (empresa, URL) relee con la misma búsqueda', async () => {
    const { service, prisma } = setup();
    const winner = { id: 'op-winner' };
    const url = 'https://acme.example/jobs/9';
    prisma.jobOpportunity.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(winner);
    prisma.jobOpportunity.create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
    const r = await service.createManual({ ...base, url }, 'web');
    expect(prisma.jobOpportunity.create.mock.calls[0][0].data).toMatchObject({ originalUrl: url, contentHash: manualOfferHash(base) });
    expect(r).toEqual({ opportunity: winner, created: false });
    expect(prisma.jobOpportunity.findFirst.mock.calls[1][0]).toEqual(prisma.jobOpportunity.findFirst.mock.calls[0][0]);
  });

  it('otros errores del alta se propagan', async () => {
    const { service, prisma } = setup();
    prisma.jobOpportunity.create.mockRejectedValueOnce(new Error('boom'));
    await expect(service.createManual(base, 'web')).rejects.toThrow('boom');
  });
});
