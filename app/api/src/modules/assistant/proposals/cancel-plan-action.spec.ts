import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { proposalAction, type ProposalContext } from './proposal-actions.js';
import { fakeTenantDb, viewer } from '../../../core/prisma/fake-tenant-db.js';

const ME = viewer('ia.usar');

const PLAN = '11111111-1111-4111-8111-111111111111';
const action = proposalAction('cancel_plan')!;

function ctx(plan: Record<string, unknown> | null) {
  const cancel = vi.fn(async () => ({ status: 'CANCELLED' }));
  const c = { db: fakeTenantDb({ agentPlan: { findFirst: vi.fn(async () => plan) } }), who: ME, plans: { cancel } } as unknown as ProposalContext;
  return { c, cancel };
}

describe('acción cancel_plan (propose_cancel_plan)', () => {
  it('valida el id', () => {
    expect(action.schema.safeParse({ planId: 'x' }).success).toBe(false);
  });

  it('resume el plan activo como cambio que confirma la persona, con pasos en marcha y pendientes', async () => {
    const { c } = ctx({ title: 'Estudiar neveras', status: 'RUNNING', steps: [{ status: 'RUNNING' }, { status: 'PENDING' }, { status: 'DONE' }] });
    const p = await action.prepare({ planId: PLAN }, c);
    expect(p.risk).toBe('write');
    expect(p.summary).toContain('«Estudiar neveras»');
    expect(p.summary).toContain('1 paso en marcha');
    expect(p.summary).toContain('1 pendientes');
  });

  it('rechaza un plan inexistente o ya terminado', async () => {
    await expect(action.prepare({ planId: PLAN }, ctx(null).c)).rejects.toBeInstanceOf(NotFoundException);
    await expect(action.prepare({ planId: PLAN }, ctx({ title: 't', status: 'DONE', steps: [] }).c)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('al confirmar usa la cancelación normal del plan', async () => {
    const { c, cancel } = ctx(null);
    expect(await action.execute({ planId: PLAN }, c, {})).toEqual({ cancelled: true });
    expect(cancel).toHaveBeenCalledWith(PLAN);
  });
});

describe('ProposalsService · ctx.plans', () => {
  it('resuelve AgentPlansService en el contenedor y cancela como la persona', async () => {
    const { ProposalsService } = await import('./proposals.service.js');
    const { AgentPlansService } = await import('../../agent-runs/plans/agent-plans.service.js');
    const cancel = vi.fn(async () => ({}));
    const moduleRef = { get: vi.fn(() => ({ cancel })) };
    const deps = Array.from({ length: 5 }, () => undefined);
    const svc = new (ProposalsService as unknown as new (...a: unknown[]) => { ctx(v: typeof ME): ProposalContext })(...deps, moduleRef);
    await svc.ctx(ME).plans!.cancel(PLAN);
    expect(moduleRef.get).toHaveBeenCalledWith(AgentPlansService, { strict: false });
    expect(cancel).toHaveBeenCalledWith(ME, PLAN);
  });
});
