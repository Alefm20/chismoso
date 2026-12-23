import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { fakeTenantDb, WHO } from '../../core/prisma/fake-tenant-db.js';
import { GoalsService } from './goals.service.js';
import { createGoalSchema } from './goals.schemas.js';

const VIEWER = { ...WHO, permissions: new Set(['ia.usar', 'ia.configurar']) };

function fakes(status = 'ACTIVE', count = 1) {
  const goal = { id: 'g1', kind: 'CLIENT', title: 'Estudiar un sector', targetCount: 3, status };
  const prisma = {
    agentGoal: {
      create: vi.fn().mockResolvedValue(goal),
      findFirst: vi.fn().mockResolvedValue(goal),
      findMany: vi.fn().mockResolvedValue([goal]),
      updateMany: vi.fn().mockResolvedValue({ count }),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  return { prisma, audit, service: new GoalsService(fakeTenantDb(prisma), audit as never) };
}

describe('GoalsService', () => {
  it('web crea un objetivo y queda auditado', async () => {
    const { service, audit } = fakes();
    await service.create(VIEWER, { kind: 'CLIENT', title: 'Estudiar un sector' }, 'web');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'agent_goal.created', ...WHO }), expect.anything());
  });

  it('el objetivo es de quien lo crea; sin ia.configurar solo se ven los propios', async () => {
    const { service, prisma } = fakes();
    await service.create(VIEWER, { kind: 'CLIENT', title: 'Estudiar un sector' }, 'web');
    expect(prisma.agentGoal.create.mock.calls[0][0].data.userId).toBe(WHO.userId);
    await service.list({ ...WHO, permissions: new Set(['ia.usar']) });
    expect(prisma.agentGoal.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { userId: WHO.userId } }));
    await service.list(VIEWER);
    expect(prisma.agentGoal.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: {} }));
  });

  it('el esquema exige título y tipo válidos', () => {
    expect(createGoalSchema.safeParse({ kind: 'CLIENT', title: 'ok' }).success).toBe(false);
    expect(createGoalSchema.safeParse({ kind: 'JOBS', title: 'Objetivo' }).success).toBe(false);
    expect(createGoalSchema.safeParse({ kind: 'OTHER', title: 'Objetivo' }).success).toBe(false);
    expect(createGoalSchema.safeParse({ kind: 'CLIENT', title: 'Clientes nuevos' }).success).toBe(true);
  });

  it('pausa un objetivo activo con escritura optimista y auditoría', async () => {
    const { service, prisma, audit } = fakes('ACTIVE');
    await service.transition(VIEWER, 'g1', 'pause', 'web');
    expect(prisma.agentGoal.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', status: 'ACTIVE' },
      data: { status: 'PAUSED', stoppedAt: undefined },
    });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'agent_goal.pause', after: { status: 'PAUSED' } }), expect.anything());
  });

  it('detener fija stoppedAt', async () => {
    const { service, prisma } = fakes('PAUSED');
    await service.transition(VIEWER, 'g1', 'stop', 'web');
    expect(prisma.agentGoal.updateMany.mock.calls[0][0].data.stoppedAt).toBeInstanceOf(Date);
  });

  it('rechaza transiciones no válidas', async () => {
    await expect(fakes('ACTIVE').service.transition(VIEWER, 'g1', 'resume', 'web')).rejects.toBeInstanceOf(BadRequestException);
    await expect(fakes('STOPPED').service.transition(VIEWER, 'g1', 'pause', 'web')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('si otro cambio llegó antes, no pisa el estado', async () => {
    await expect(fakes('ACTIVE', 0).service.transition(VIEWER, 'g1', 'pause', 'web')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('plugin no crea ni cambia objetivos: 403 y auditado (CA-5)', async () => {
    const { service, prisma, audit } = fakes();
    await expect(service.create(VIEWER, { kind: 'CLIENT', title: 'x x x' }, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.transition(VIEWER, 'g1', 'stop', 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.agentGoal.create).not.toHaveBeenCalled();
    expect(prisma.agentGoal.updateMany).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'agent_goal.stop_denied', actorType: 'AGENT' }));
  });
});
