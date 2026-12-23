import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PERMISSION_KEYS } from '../../core/auth/permission-registry.js';
import { fakeTenantDb, WHO } from '../../core/prisma/fake-tenant-db.js';
import { GoalsService } from './goals.service.js';
import { createGoalSchema } from './goals.schemas.js';

const VIEWER = { ...WHO, permissions: new Set(['ia.usar', 'ia.configurar']) };

function fakes(status = 'ACTIVE', count = 1, over: object = {}, owner: string[] | null = ['ia.usar']) {
  const goal = { id: 'g1', kind: 'CLIENT', title: 'Estudiar un sector', targetCount: 3, userId: WHO.userId, runs: [], ...over, status };
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: WHO.userId, name: 'Ana' }]),
    agentGoal: {
      create: vi.fn().mockResolvedValue(goal),
      findFirst: vi.fn().mockResolvedValue(goal),
      findMany: vi.fn().mockResolvedValue([goal]),
      updateMany: vi.fn().mockResolvedValue({ count }),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  return { prisma, audit, service: new GoalsService(fakeTenantDb(prisma), audit as never, { load: async () => owner && { permissions: new Set(owner) } } as never) };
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
      data: { status: 'PAUSED', pausedReason: null, stoppedAt: undefined },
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

  describe('agentes programados', () => {
    const input = { kind: 'INFORME_SEMANAL' as const, title: 'Informe del lunes' };

    it('sin horario ni presupuesto usa los de su tipo', async () => {
      const { service, prisma } = fakes();
      const all = { ...WHO, permissions: new Set<string>(PERMISSION_KEYS) };
      await service.create(all, input, 'web');
      expect(prisma.agentGoal.create.mock.calls[0][0].data).toMatchObject({ userId: WHO.userId, schedule: { hour: 8, weekdays: [1] }, budget: { maxTurns: 15, tokensPerDay: 100_000 } });
    });

    it('nadie crea uno que lea lo que esa persona no puede ver', async () => {
      const { service, prisma } = fakes();
      await expect(service.create(VIEWER, input, 'web')).rejects.toMatchObject({ code: 'AGENT_PERMISSION' });
      expect(prisma.agentGoal.create).not.toHaveBeenCalled();
    });

    it('no se reanuda si quien lo creó sigue sin el permiso', async () => {
      const { service, prisma } = fakes('PAUSED', 1, { kind: 'INFORME_SEMANAL' }, ['ia.usar']);
      await expect(service.transition(VIEWER, 'g1', 'resume', 'web')).rejects.toMatchObject({ code: 'AGENT_PERMISSION' });
      expect(prisma.agentGoal.updateMany).not.toHaveBeenCalled();
    });

    it('dice quién lo creó, la última ejecución y la siguiente', async () => {
      const runs = [{ id: 'r1', window: '2020-01-01', status: 'COMPLETED' }];
      const [view] = await fakes('ACTIVE', 1, { kind: 'INFORME_SEMANAL', schedule: { hour: 8, weekdays: [1] }, runs }).service.list(VIEWER);
      expect(view).toMatchObject({ createdBy: { name: 'Ana' }, lastRun: { id: 'r1' }, nextRunAt: expect.any(Date) });
      expect(view).not.toHaveProperty('runs');
      expect((await fakes('PAUSED', 1, { kind: 'INFORME_SEMANAL' }).service.list(VIEWER))[0].nextRunAt).toBeNull();
    });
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
