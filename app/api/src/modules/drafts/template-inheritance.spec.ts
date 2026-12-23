import { inheritedTemplateKey } from './template-inheritance.js';
import { DraftsService } from './drafts.service.js';

describe('inheritedTemplateKey (B2-S7)', () => {
  it('toma la plantilla de la primera candidatura enviada a esa empresa', async () => {
    const findFirst = vi.fn(async () => ({ draft: { templateKey: 'creative' } }));
    expect(await inheritedTemplateKey({ communicationEvent: { findFirst } } as never, 'c1')).toBe('creative');
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        // El envío más antiguo, de una candidatura (con oferta) con plantilla a esa empresa.
        where: { type: 'SENT', draft: { templateKey: { not: null }, jobOpportunityId: { not: null }, recipientChannel: { companyId: 'c1' } } },
        orderBy: { occurredAt: 'asc' },
      }),
    );
  });

  it('sin candidatura previa con plantilla enviada: null (el correo sigue siendo texto plano)', async () => {
    expect(await inheritedTemplateKey({ communicationEvent: { findFirst: vi.fn(async () => null) } } as never, 'c1')).toBeNull();
  });

  it('ignora una clave que ya no existe', async () => {
    expect(await inheritedTemplateKey({ communicationEvent: { findFirst: vi.fn(async () => ({ draft: { templateKey: 'vieja' } })) } } as never, 'c1')).toBeNull();
  });
});

describe('DraftsService.create · plantilla heredada', () => {
  function setup(inherited: string | null) {
    const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'd1', subject: 's', version: 1, ...data }));
    const prisma = {
      contactChannel: { findUnique: vi.fn(async () => ({ id: 'ch1', companyId: 'c1', type: 'FORM', value: 'x' })) },
      outreachDraft: { create },
      communicationEvent: { findFirst: vi.fn(async () => (inherited ? { draft: { templateKey: inherited } } : null)) },
    };
    const svc = new DraftsService(prisma as never, { record: vi.fn() } as never, { get: vi.fn() } as never);
    return { svc, create };
  }
  const input = { targetType: 'JOB_OPPORTUNITY' as const, jobOpportunityId: 'o1', recipientChannelId: 'ch1', subject: 'Seguimiento', body: 'Hola', attachments: [], citedFactIds: [], citedEvidenceIds: [] };

  it('un seguimiento sin plantilla propia hereda la de la primera candidatura (con su versión vigente)', async () => {
    const h = setup('creative');
    await h.svc.create(input, 'plugin');
    expect(h.create.mock.calls[0][0].data).toMatchObject({ templateKey: 'creative', templateVersion: 2 });
  });

  it('una plantilla explícita manda sobre la heredada', async () => {
    const h = setup('creative');
    await h.svc.create({ ...input, templateKey: 'executive' }, 'plugin');
    expect(h.create.mock.calls[0][0].data).toMatchObject({ templateKey: 'executive' });
  });

  it('sin plantilla previa el borrador queda como siempre (sin templateKey)', async () => {
    const h = setup(null);
    await h.svc.create(input, 'plugin');
    expect(h.create.mock.calls[0][0].data).not.toHaveProperty('templateKey');
  });
});
