import { describe, expect, it, vi } from 'vitest';
import { ProposalsService } from './proposals.service.js';
import { fakeTenantDb, viewer, WHO } from '../../../core/prisma/fake-tenant-db.js';

const ME = viewer('ia.usar');

// Slice 4 (REQ-060): crear una propuesta avisa en el centro de notificaciones.
function setup(withNotifications = true) {
  const prisma = {
    agentPlan: { findFirst: vi.fn().mockResolvedValue({ id: 'pl1', title: 'Estudiar neveras', status: 'RUNNING', steps: [] }) },
    actionProposal: {
      updateMany: vi.fn(),
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'p1', status: 'PENDING', createdAt: new Date(), ...data })),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  const notifications = { notify: vi.fn().mockResolvedValue(null) };
  const service = new ProposalsService(
    fakeTenantDb(prisma),
    audit as never,
    { assertEffectsAllowed: vi.fn() } as never,
    { peopleWith: async () => [WHO.userId] } as never,
    (withNotifications ? notifications : undefined) as never,
  );
  return { service, notifications };
}

const input = { tool: 'cancel_plan', params: { planId: '00000000-0000-4000-8000-000000000001' } };

describe('ProposalsService · notificación', () => {
  it('al crear una propuesta emite PROPOSAL_PENDING con dedupeKey', async () => {
    const { service, notifications } = setup();
    await service.create(ME, input as never, 'plugin');
    expect(notifications.notify).toHaveBeenCalledWith(
      WHO,
      expect.objectContaining({ kind: 'PROPOSAL_PENDING', entityId: 'p1', dedupeKey: 'proposal:p1', link: '/assistant' }),
    );
  });

  it('sin servicio de notificaciones la propuesta se crea igual', async () => {
    const { service } = setup(false);
    await expect(service.create(ME, input as never, 'plugin')).resolves.toBeTruthy();
  });
});
