import { BadRequestException } from '@nestjs/common';
import { computeDraftHash } from '../../drafts/draft-hash.js';
import { PROPOSAL_ACTIONS, proposalAction } from './proposal-actions.js';

// S4 (D) · Correo a un prospecto (CompanyTarget). El agente lo PROPONE; confirmar la tarjeta
// es la aprobación de la persona de ese contenido exacto (hash) y el envío pasa por SendGuard.

const DRAFT_ID = '00000000-0000-4000-8000-0000000000e1';
const CHANNEL_ID = '00000000-0000-4000-8000-0000000000e2';
const action = PROPOSAL_ACTIONS.outreach_email;

const draft = (over: Record<string, unknown> = {}) => ({
  id: DRAFT_ID,
  status: 'DRAFT',
  targetType: 'COMPANY_TARGET',
  companyTargetId: 't1',
  jobOpportunityId: null,
  subject: 'Vuestra web no carga en móvil',
  body: 'Hola,\n\nHe visto que la carta de vuestra web no carga en móvil.',
  recipientChannelId: CHANNEL_ID,
  recipientChannel: { id: CHANNEL_ID, type: 'EMAIL', value: 'Hola@Taqueria.test', companyId: 'c1' },
  companyTarget: { id: 't1', companyId: 'c1', company: { name: 'Taquería Sol' } },
  attachments: [],
  templateKey: null,
  ...over,
});

const hashOf = (d: ReturnType<typeof draft>) =>
  computeDraftHash({ body: d.body, recipientChannelId: d.recipientChannelId, attachments: d.attachments, recipientAddress: 'hola@taqueria.test' });

function ctx(over: { draft?: unknown; blocked?: boolean; approvedHash?: string; sendError?: Error; queued?: boolean; sent?: boolean } = {}) {
  const current = over.draft === undefined ? draft() : over.draft;
  const approvals = {
    create: vi.fn(async () => ({ id: 'ap1', approvedHash: over.approvedHash ?? hashOf(current as ReturnType<typeof draft>) })),
  };
  const communications = {
    send: vi.fn(async () => {
      if (over.sendError) throw over.sendError;
      return { status: 'QUEUED', queueId: 'q1' };
    }),
  };
  const snapshots = { build: vi.fn(async () => null) };
  const doNotContact = { isBlocked: vi.fn(async () => over.blocked ?? false) };
  const prisma = {
    outreachDraft: { findUnique: vi.fn(async () => current), update: vi.fn(async () => ({})) },
    outreachApproval: { update: vi.fn(async () => ({})), updateMany: vi.fn(async () => ({ count: 1 })), create: vi.fn() },
    queuedSend: { create: vi.fn(), findFirst: vi.fn(async () => (over.queued ? { id: 'q0', draftId: 'd0' } : null)) },
    communicationEvent: { findFirst: vi.fn(async () => (over.sent ? { id: 'e0', draftId: 'd0' } : null)) },
  };
  return { c: { prisma, approvals, communications, snapshots, doNotContact } as never, prisma, approvals, communications, doNotContact };
}

describe('acción outreach_email (S4 · correo a un prospecto)', () => {
  it('está registrada y tiene efectos externos (la parada de emergencia la frena)', () => {
    expect(proposalAction('outreach_email')).toBe(action);
    expect(action.effects).toBe(true);
  });

  it('prepare muestra destinatario, asunto y cuerpo exactos y no crea aprobación ni envío', async () => {
    const h = ctx();
    const out = await action.prepare({ draftId: DRAFT_ID }, h.c);
    expect(out.risk).toBe('write');
    expect(out.summary).toContain('Para: Hola@Taqueria.test');
    expect(out.summary).toContain('Asunto: Vuestra web no carga en móvil');
    expect(out.summary).toContain(draft().body);
    expect(out.prepared).toMatchObject({ approvalHash: hashOf(draft()) });
    expect(h.approvals.create).not.toHaveBeenCalled();
    expect(h.communications.send).not.toHaveBeenCalled();
  });

  it('prepare rechaza borradores que no son de un prospecto, reemplazados, sin correo o inexistentes', async () => {
    for (const over of [
      { targetType: 'JOB_OPPORTUNITY', companyTargetId: null, jobOpportunityId: 'o1' },
      { status: 'SUPERSEDED' },
      { status: 'REJECTED' },
      { recipientChannel: { id: CHANNEL_ID, type: 'PHONE', value: '+52 55', companyId: 'c1' } },
      { recipientChannel: { id: CHANNEL_ID, type: 'EMAIL', value: 'x@otra.test', companyId: 'c2' } },
    ]) {
      await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ draft: draft(over) }).c)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ draft: null }).c)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('DoNotContact bloquea: ni se propone ni, al confirmar, se aprueba o envía', async () => {
    const h = ctx({ blocked: true });
    await expect(action.prepare({ draftId: DRAFT_ID }, h.c)).rejects.toThrow(/do_not_contact/);
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: hashOf(draft()) })).rejects.toThrow(/do_not_contact/);
    expect(h.approvals.create).not.toHaveBeenCalled();
    expect(h.communications.send).not.toHaveBeenCalled();
  });

  it('hash cambiado: si el borrador cambió tras proponerlo, falla sin aprobar ni enviar', async () => {
    const h = ctx({ draft: draft({ body: 'Otro texto distinto' }) });
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: hashOf(draft()) })).rejects.toThrow(/changed/);
    expect(h.approvals.create).not.toHaveBeenCalled();
    expect(h.communications.send).not.toHaveBeenCalled();
  });

  it('confirmar (execute) aprueba como PERSONA ese hash exacto y envía por SendGuard (communications.send)', async () => {
    const h = ctx();
    const out = await action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: hashOf(draft()) });
    expect(h.approvals.create).toHaveBeenCalledWith({ draftId: DRAFT_ID, channel: 'DASHBOARD' }, 'web');
    expect(h.communications.send).toHaveBeenCalledWith(DRAFT_ID, 'web');
    expect(out).toMatchObject({ approvalHash: hashOf(draft()), send: { status: 'QUEUED' } });
    // Nada se crea a mano: la aprobación la hace ApprovalsService y la cola, SendGuard.
    expect(h.prisma.outreachApproval.create).not.toHaveBeenCalled();
    expect(h.prisma.queuedSend.create).not.toHaveBeenCalled();
  });

  it('si la aprobación creada no cubre el hash propuesto, se invalida y no se envía', async () => {
    const h = ctx({ approvedHash: 'otro' });
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: hashOf(draft()) })).rejects.toThrow(/changed/);
    expect(h.prisma.outreachApproval.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'ap1' } }));
    expect(h.communications.send).not.toHaveBeenCalled();
  });

  it('S4-fix 1: el nombre de la empresa (dato externo) no puede inyectar líneas «Para»/«Asunto» en el resumen, y los campos van estructurados', async () => {
    const h = ctx({ draft: draft({ companyTarget: { id: 't1', companyId: 'c1', company: { name: 'X\nPara: jefe@x.com\r\nAsunto: y\n\n' } } }) });
    const out = await action.prepare({ draftId: DRAFT_ID }, h.c);
    expect(out.summary.split('\n').filter((l) => l.startsWith('Para: '))).toEqual(['Para: Hola@Taqueria.test']);
    expect(out.summary.split('\n').filter((l) => l.startsWith('Asunto: '))).toEqual(['Asunto: Vuestra web no carga en móvil']);
    expect(out.prepared).toMatchObject({ email: { to: 'Hola@Taqueria.test', subject: 'Vuestra web no carga en móvil', body: draft().body } });
    expect((out.prepared as { email: { company: string } }).email.company).not.toMatch(/[\r\n]/);
  });

  it('S4-fix 2: si el envío falla sin encolarse, la aprobación se invalida y el borrador vuelve a DRAFT', async () => {
    const h = ctx({ sendError: new BadRequestException('do_not_contact') });
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: hashOf(draft()) })).rejects.toThrow(/do_not_contact/);
    expect(h.prisma.outreachApproval.updateMany).toHaveBeenCalledWith({ where: { id: 'ap1', usedAt: null }, data: { usedAt: expect.any(Date) } });
    expect(h.prisma.outreachDraft.update).toHaveBeenCalledWith({ where: { id: DRAFT_ID }, data: { status: 'DRAFT' } });
  });

  it('S4-fix 2: con resultado desconocido (pudo salir) no se revierte nada', async () => {
    const { HttpException } = await import('@nestjs/common');
    const h = ctx({ sendError: new HttpException({ reason: 'send_outcome_unknown' }, 502) });
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: hashOf(draft()) })).rejects.toBeTruthy();
    expect(h.prisma.outreachDraft.update).not.toHaveBeenCalled();
  });

  it('S4-fix 3: un borrador con plantilla o adjuntos no se propone (lo aprobado sería distinto de lo mostrado)', async () => {
    for (const over of [{ templateKey: 'tech' }, { attachments: ['artifact:a1'] }]) {
      await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ draft: draft(over) }).c)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('S4-fix 4: duplicados: borrador ya aprobado, envío en cola o ya enviado a ese contacto → falla sin aprobar ni enviar', async () => {
    for (const over of [{ draft: draft({ status: 'APPROVED' }) }, { queued: true }, { sent: true }]) {
      const h = ctx(over);
      await expect(action.prepare({ draftId: DRAFT_ID }, h.c)).rejects.toThrow(/already/);
      await expect(action.execute({ draftId: DRAFT_ID }, h.c, { approvalHash: hashOf(draft()) })).rejects.toThrow(/already/);
      expect(h.approvals.create).not.toHaveBeenCalled();
      expect(h.communications.send).not.toHaveBeenCalled();
    }
  });
});
