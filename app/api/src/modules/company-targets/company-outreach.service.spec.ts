import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CompanyOutreachService } from './company-outreach.service.js';

// S4 (D) · prepare_outreach_email: crea el borrador COMPANY_TARGET (no aprueba ni envía).
const TARGET = '00000000-0000-4000-8000-0000000000f1';
const CHANNEL = '00000000-0000-4000-8000-0000000000f2';
const EVIDENCE = '00000000-0000-4000-8000-0000000000f3';

function build(over: { channel?: unknown; blocked?: boolean; evidence?: { id: string }[]; template?: boolean; sent?: boolean } = {}) {
  const prisma = {
    companyTarget: { findUnique: vi.fn(async () => ({ id: TARGET, companyId: 'c1', company: { name: 'Taquería Sol' } })) },
    contactChannel: {
      findUnique: vi.fn(async () => (over.channel === undefined ? { id: CHANNEL, type: 'EMAIL', value: 'hola@taqueria.test', companyId: 'c1' } : over.channel)),
    },
    evidence: { findMany: vi.fn(async () => over.evidence ?? [{ id: EVIDENCE }]) },
    outreachApproval: { create: vi.fn() },
    queuedSend: { findFirst: vi.fn(async () => null) },
    communicationEvent: { findFirst: vi.fn(async () => (over.sent ? { id: 'e0' } : null)) },
  };
  const drafts = {
    create: vi.fn(async (input: { subject: string; body: string }) => ({
      id: 'd1',
      version: 1,
      contentHash: 'h1',
      subject: input.subject,
      body: `${input.body}\n\nSi no quieres más correos, responde BAJA.`,
      templateKey: over.template ? 'tech' : null,
      status: 'DRAFT',
    })),
    revise: vi.fn(async (_id: string, _input: unknown) => ({ id: 'd2', version: 2, contentHash: 'h2', subject: 'Vuestra web', body: 'Hola', templateKey: null, status: 'DRAFT' })),
  };
  const doNotContact = { isBlocked: vi.fn(async () => over.blocked ?? false) };
  const service = new CompanyOutreachService(prisma as never, drafts as never, doNotContact as never);
  return { service, prisma, drafts, doNotContact };
}

const input = { contactChannelId: CHANNEL, subject: 'Vuestra web', body: 'Hola', citedEvidenceIds: [EVIDENCE], citedFactIds: [] };

describe('CompanyOutreachService.prepareEmail', () => {
  it('crea un OutreachDraft COMPANY_TARGET y devuelve la vista previa exacta (sin aprobación)', async () => {
    const h = build();
    const out = await h.service.prepareEmail(TARGET, input, 'plugin');
    expect(h.drafts.create).toHaveBeenCalledWith(
      {
        targetType: 'COMPANY_TARGET',
        companyTargetId: TARGET,
        recipientChannelId: CHANNEL,
        subject: 'Vuestra web',
        body: 'Hola',
        attachments: [],
        citedEvidenceIds: [EVIDENCE],
        citedFactIds: [],
      },
      'plugin',
    );
    expect(out).toMatchObject({
      draftId: 'd1',
      contentHash: 'h1',
      to: 'hola@taqueria.test',
      company: 'Taquería Sol',
      subject: 'Vuestra web',
      body: 'Hola\n\nSi no quieres más correos, responde BAJA.',
    });
    expect(h.prisma.outreachApproval.create).not.toHaveBeenCalled();
  });

  it('rechaza un contacto que no es EMAIL, de otra empresa o inexistente', async () => {
    for (const channel of [
      { id: CHANNEL, type: 'PHONE', value: '+52', companyId: 'c1' },
      { id: CHANNEL, type: 'EMAIL', value: 'x@otra.test', companyId: 'c2' },
      null,
    ]) {
      const h = build({ channel });
      await expect(h.service.prepareEmail(TARGET, input, 'plugin')).rejects.toBeInstanceOf(BadRequestException);
      expect(h.drafts.create).not.toHaveBeenCalled();
    }
  });

  it('DoNotContact bloquea: no se crea el borrador', async () => {
    const h = build({ blocked: true });
    await expect(h.service.prepareEmail(TARGET, input, 'plugin')).rejects.toThrow(/do_not_contact/);
    expect(h.drafts.create).not.toHaveBeenCalled();
  });

  it('solo cita evidencias de esa empresa objetivo', async () => {
    const h = build({ evidence: [] });
    await expect(h.service.prepareEmail(TARGET, input, 'plugin')).rejects.toThrow(/evidence/);
    expect(h.drafts.create).not.toHaveBeenCalled();
  });

  it('404 si el prospecto no existe', async () => {
    const h = build();
    h.prisma.companyTarget.findUnique.mockResolvedValueOnce(null as never);
    await expect(h.service.prepareEmail(TARGET, input, 'plugin')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('S4-fix 3: si el borrador heredó plantilla, se quita (texto plano: lo aprobado es lo que se ve)', async () => {
    const h = build({ template: true });
    const out = await h.service.prepareEmail(TARGET, input, 'plugin');
    expect(h.drafts.revise).toHaveBeenCalledWith('d1', { templateKey: null }, 'plugin');
    expect(out).toMatchObject({ draftId: 'd2', templateKey: null, contentHash: 'h2' });
  });

  it('S4-fix 4: no prepara otro correo si ya se envió (o está en cola) a ese contacto de ese prospecto', async () => {
    const h = build({ sent: true });
    await expect(h.service.prepareEmail(TARGET, input, 'plugin')).rejects.toThrow(/already/);
    expect(h.drafts.create).not.toHaveBeenCalled();
  });
});
