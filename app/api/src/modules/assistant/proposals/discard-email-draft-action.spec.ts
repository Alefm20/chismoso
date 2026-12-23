import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PROPOSAL_ACTIONS, proposalAction } from './proposal-actions.js';

// Paquete correo · descartar un borrador. El agente lo PROPONE (tarjeta); al confirmar la persona,
// el borrador queda REJECTED y sus aprobaciones pendientes se anulan. Nunca se borra de la base
// ni se descarta un correo que ya salió, está en cola o se está enviando.

const DRAFT_ID = '00000000-0000-4000-8000-0000000000d1';
const action = PROPOSAL_ACTIONS.discard_email_draft;

const draft = (over: Record<string, unknown> = {}) => ({
  id: DRAFT_ID,
  status: 'DRAFT',
  subject: 'Idea para simplificar la inscripción',
  version: 2,
  recipientChannel: { value: 'office@quest.test' },
  companyTarget: { company: { name: 'Quest English' } },
  jobOpportunity: null,
  ...over,
});

function ctx(over: { draft?: unknown; delivered?: number; queued?: string | null } = {}) {
  const current = over.draft === undefined ? draft() : over.draft;
  const reads = {
    findUnique: vi.fn(async () => current),
    count: vi.fn(async () => over.delivered ?? 0),
    queued: vi.fn(async () => (over.queued ? { status: over.queued } : null)),
  };
  const tx = {
    outreachDraft: { findUnique: reads.findUnique, updateMany: vi.fn(async () => ({ count: 1 })) },
    communicationEvent: { count: reads.count },
    queuedSend: { findUnique: reads.queued },
    outreachApproval: { updateMany: vi.fn(async () => ({ count: 1 })) },
  };
  const prisma = {
    outreachDraft: { findUnique: reads.findUnique },
    communicationEvent: { count: reads.count },
    queuedSend: { findUnique: reads.queued },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  return { c: { prisma } as never, prisma, tx };
}

describe('acción discard_email_draft (paquete correo)', () => {
  it('está registrada y no tiene efectos externos', () => {
    expect(proposalAction('discard_email_draft')).toBe(action);
    expect(action.effects).toBeFalsy();
  });

  it('prepare describe empresa, destinatario y asunto, y no toca nada', async () => {
    const h = ctx();
    const out = await action.prepare({ draftId: DRAFT_ID }, h.c);
    expect(out.risk).toBe('destructive');
    expect(out.summary).toContain('Quest English');
    expect(out.summary).toContain('office@quest.test');
    expect(out.summary).toContain('Idea para simplificar la inscripción');
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('borrador inexistente → 404; ya sustituido o descartado → 400', async () => {
    await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ draft: null }).c)).rejects.toBeInstanceOf(NotFoundException);
    for (const status of ['SUPERSEDED', 'REJECTED']) {
      await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ draft: draft({ status }) }).c)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('no se descarta un correo enviado, en envío o en cola/resultado desconocido (409)', async () => {
    await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ delivered: 1 }).c)).rejects.toBeInstanceOf(ConflictException);
    for (const queued of ['QUEUED', 'UNKNOWN_OUTCOME']) {
      await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ queued }).c)).rejects.toBeInstanceOf(ConflictException);
    }
    // Una fila de cola cancelada no impide descartar.
    await expect(action.prepare({ draftId: DRAFT_ID }, ctx({ queued: 'CANCELLED' }).c)).resolves.toBeTruthy();
  });

  it('execute revalida, anula las aprobaciones vivas y deja el borrador REJECTED (sin borrar)', async () => {
    const h = ctx();
    expect(await action.execute({ draftId: DRAFT_ID }, h.c, {})).toEqual({ discarded: true, draftId: DRAFT_ID });
    expect(h.tx.outreachApproval.updateMany).toHaveBeenCalledWith({ where: { draftId: DRAFT_ID, usedAt: null }, data: { usedAt: expect.any(Date) } });
    expect(h.tx.outreachDraft.updateMany).toHaveBeenCalledWith({
      where: { id: DRAFT_ID, status: { notIn: ['SUPERSEDED', 'REJECTED'] } },
      data: { status: 'REJECTED' },
    });
  });

  it('execute: si salió o se encoló entre la propuesta y la confirmación, no descarta (comprobado dentro de la transacción)', async () => {
    for (const over of [{ delivered: 1 }, { queued: 'QUEUED' }]) {
      const h = ctx(over);
      await expect(action.execute({ draftId: DRAFT_ID }, h.c, {})).rejects.toBeInstanceOf(ConflictException);
      expect(h.prisma.$transaction).toHaveBeenCalled();
      expect(h.tx.outreachDraft.updateMany).not.toHaveBeenCalled();
      expect(h.tx.outreachApproval.updateMany).not.toHaveBeenCalled();
    }
  });

  it('execute: si otro lo cambió a la vez (0 filas), falla sin efectos a medias', async () => {
    const h = ctx();
    h.tx.outreachDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(action.execute({ draftId: DRAFT_ID }, h.c, {})).rejects.toBeInstanceOf(ConflictException);
  });
});
