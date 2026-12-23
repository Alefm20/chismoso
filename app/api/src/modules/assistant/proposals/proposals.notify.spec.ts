import { describe, expect, it, vi } from 'vitest';
import { ProposalsService } from './proposals.service.js';

// Slice 4 (REQ-060): crear una propuesta avisa en el centro de notificaciones.
function setup(withNotifications = true) {
  const prisma = {
    professionalFact: { findUnique: vi.fn().mockResolvedValue({ id: 'f1', kind: 'SKILL', content: 'Node.js' }) },
    actionProposal: {
      updateMany: vi.fn(),
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'p1', status: 'PENDING', createdAt: new Date(), ...data })),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  const notifications = { notify: vi.fn().mockResolvedValue(null) };
  const service = new ProposalsService(
    prisma as never,
    audit as never,
    {} as never,
    {} as never,
    {} as never,
    { assertEffectsAllowed: vi.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    (withNotifications ? notifications : undefined) as never,
  );
  return { service, notifications };
}

const input = { tool: 'review_fact', params: { factId: '00000000-0000-4000-8000-000000000001', decision: 'CONFIRM' } };

describe('ProposalsService · notificación', () => {
  it('al crear una propuesta emite PROPOSAL_PENDING con dedupeKey', async () => {
    const { service, notifications } = setup();
    await service.create(input as never, 'plugin');
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'PROPOSAL_PENDING', entityId: 'p1', dedupeKey: 'proposal:p1', link: '/assistant' }),
    );
  });

  it('sin servicio de notificaciones la propuesta se crea igual', async () => {
    const { service } = setup(false);
    await expect(service.create(input as never, 'plugin')).resolves.toBeTruthy();
  });

  it('S4: el aviso del correo a un prospecto lleva un resumen corto, no el correo entero', async () => {
    const { service, notifications } = setup();
    const { PROPOSAL_ACTIONS } = await import('./proposal-actions.js');
    vi.spyOn(PROPOSAL_ACTIONS.outreach_email, 'prepare').mockResolvedValueOnce({
      summary: 'Enviar este correo a «Acme». Al confirmar…\nPara: a@acme.test\nAsunto: Hola\n\nCUERPO SECRETO largo',
      risk: 'write',
      prepared: { approvalHash: 'h' },
    });
    await service.create({ tool: 'outreach_email', params: { draftId: '00000000-0000-4000-8000-000000000002' } } as never, 'plugin');
    const body = (notifications.notify.mock.calls[0][0] as { body: string }).body;
    expect(body).not.toContain('CUERPO SECRETO');
    expect(body).toContain('a@acme.test');
  });
});
