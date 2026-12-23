import { BadRequestException } from '@nestjs/common';
import { PROPOSAL_ACTIONS, proposalAction } from './proposal-actions.js';

const DRAFT_ID = '00000000-0000-4000-8000-000000000009';
const action = PROPOSAL_ACTIONS.application_email;

const draft = (over: Record<string, unknown> = {}) => ({
  id: DRAFT_ID,
  status: 'DRAFT',
  subject: 'Candidatura',
  jobOpportunityId: 'o1',
  templateKey: 'tech',
  templateVersion: 1,
  recipientChannel: { type: 'EMAIL', value: 'rrhh@acme.test' },
  attachments: ['artifact:art-1'],
  previousVersionId: null,
  ...over,
});
const snap = (hash = 'h1') => ({ approvalHash: hash, mail: { body: 't', html: '<p>' }, approvedAttachments: [{ artifactId: 'a', sha256: 's', filename: 'CV_Ana_Acme.pdf' }] });

function ctx(over: { draft?: unknown; snapshot?: unknown; approval?: unknown; sent?: boolean } = {}) {
  const approvals = { create: vi.fn(async () => ({ id: 'ap1' })) };
  const communications = { send: vi.fn(async () => ({ status: 'SENT' })) };
  const snapshots = { build: vi.fn(async () => over.snapshot ?? snap()) };
  const prisma = {
    outreachDraft: { findUnique: vi.fn(async () => (over.draft === undefined ? draft() : over.draft)) },
    application: { findUnique: vi.fn(async () => ({ id: 'app-1' })), findFirst: vi.fn(async () => ({ id: 'app-1', artifacts: [{ id: 'art-1' }] })) },
    submissionAttempt: { findFirst: vi.fn(async () => (over.sent ? { id: 'att-1', updatedAt: new Date(), outreachDraftId: 'd0' } : null)) },
    communicationEvent: { findFirst: vi.fn(async () => null) },
    outreachApproval: { findFirst: vi.fn(async () => (over.approval === undefined ? null : over.approval)) },
  };
  return { c: { prisma, approvals, communications, snapshots } as never, prisma, approvals, communications, snapshots };
}

describe('acción application_email (B2-S5)', () => {
  it('está registrada, con efectos externos (la parada de emergencia la frena)', () => {
    expect(proposalAction('application_email')).toBe(action);
    expect(action.effects).toBe(true);
  });

  it('prepare describe destinatario, plantilla y adjunto desde los datos reales y no envía nada', async () => {
    const h = ctx();
    const out = await action.prepare({ draftId: DRAFT_ID }, h.c);
    expect(out.summary).toContain('rrhh@acme.test');
    expect(out.summary).toContain('tech');
    expect(out.summary).toContain('CV_Ana_Acme.pdf');
    expect(out.prepared).toMatchObject({ approvalHash: 'h1' });
    expect(h.approvals.create).not.toHaveBeenCalled();
    expect(h.communications.send).not.toHaveBeenCalled();
  });

  it('prepare rechaza borradores reemplazados, sin plantilla o sin correo', async () => {
    for (const over of [{ status: 'SUPERSEDED' }, { templateKey: null }, { recipientChannel: { type: 'FORM', value: 'x' } }]) {
      await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ draft: draft(over) }).c)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ draft: null }).c)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('S12: con la candidatura ya enviada, prepare y execute fallan con application_already_sent y no envían ni gastan la aprobación', async () => {
    const h = ctx({ sent: true, approval: { id: 'ap1' } });
    await expect(action.prepare({ draftId: DRAFT_ID }, h.c)).rejects.toThrow(/application_already_sent/);
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: 'h1' })).rejects.toThrow(/application_already_sent/);
    expect(h.communications.send).not.toHaveBeenCalled();
    expect(h.approvals.create).not.toHaveBeenCalled();
  });

  it('S12: también sin adjunto (acción de candidatura) se bloquea si la candidatura ya se envió; un borrador sin sentido de candidatura (sin oferta) ya lo rechaza la acción', async () => {
    const h = ctx({ sent: true, draft: draft({ attachments: [] }) });
    await expect(action.prepare({ draftId: DRAFT_ID }, h.c)).rejects.toThrow(/application_already_sent/);
  });

  it('prepare enlaza a la página de la candidatura para revisar y aprobar la vista previa', async () => {
    const out = await action.prepare({ draftId: DRAFT_ID }, ctx().c);
    expect(out.summary).toContain('/applications/app-1');
    expect(out.prepared).toMatchObject({ reviewPath: '/applications/app-1' });
  });

  it('execute SIN aprobación previa de la vista previa: falla con needs_preview_approval y sin efectos', async () => {
    const h = ctx({ approval: null });
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: 'h1' })).rejects.toThrow(/needs_preview_approval/);
    expect(h.approvals.create).not.toHaveBeenCalled();
    expect(h.communications.send).not.toHaveBeenCalled();
  });

  it('execute CON aprobación vigente para el hash actual: solo envía (nunca aprueba)', async () => {
    const h = ctx({ approval: { id: 'ap1' } });
    await action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: 'h1' });
    expect(h.prisma.outreachApproval.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ draftId: DRAFT_ID, approvedHash: 'h1', usedAt: null }) }),
    );
    expect(h.approvals.create).not.toHaveBeenCalled();
    expect(h.communications.send).toHaveBeenCalledWith(DRAFT_ID, 'web');
  });

  it('execute no envía si lo que se propuso ya no es lo que hay ahora (plantilla, texto o PDF cambiados)', async () => {
    const h = ctx({ snapshot: snap('otro'), approval: { id: 'ap1' } });
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: 'h1' })).rejects.toBeInstanceOf(BadRequestException);
    expect(h.communications.send).not.toHaveBeenCalled();
  });
});
