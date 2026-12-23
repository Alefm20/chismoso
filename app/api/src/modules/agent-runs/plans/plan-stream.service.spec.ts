import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentPlansService } from './agent-plans.service.js';
import { fixtureTemplatesDir, validInput } from './plan-fixtures.js';
import { planFakeDb } from './plan-fake-db.js';
import { PlanEventsService } from './plan-events.service.js';
import { PlanProcesses } from './plan-processes.js';
import { PlanStreamService, type PlanStreamEvent } from './plan-stream.service.js';
import { fakeTenantDb, viewer, PERSON, TENANT, WHO } from '../../../core/prisma/fake-tenant-db.js';

const ME = viewer('ia.usar');
const MINE = { tenantId: TENANT, userId: PERSON };

async function setup() {
  const db = planFakeDb();
  const events = new PlanEventsService();
  const plans = new AgentPlansService(fakeTenantDb(db.prisma), db.audit as never, events, new PlanProcesses(), fixtureTemplatesDir());
  const plan = await plans.createProposed(WHO, validInput());
  const stream = new PlanStreamService(fakeTenantDb(db.prisma), events);
  return { ...db, events, plan, stream };
}

describe('PlanStreamService', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('emite al cambiar el plan y los pasos en la BD (otro proceso) y cierra al quedar terminal', async () => {
    const t = await setup();
    const got: PlanStreamEvent[] = [];
    let done = false;
    t.stream.stream(ME, t.plan.id, 2000).subscribe({ next: (e) => got.push(e), complete: () => (done = true) });
    await vi.advanceTimersByTimeAsync(2000);
    expect(got).toEqual([]); // sin cambios no hay eventos

    t.plans[0].status = 'RUNNING';
    t.steps[0].status = 'RUNNING';
    await vi.advanceTimersByTimeAsync(2000);
    expect(got.map((e) => [e.type, e.stepOrder, e.status])).toEqual([
      ['plan.status', undefined, 'RUNNING'],
      ['step.status', 1, 'RUNNING'],
    ]);
    expect(got[0].planId).toBe(t.plan.id);
    expect(typeof got[0].at).toBe('string');

    t.plans[0].status = 'DONE';
    await vi.advanceTimersByTimeAsync(2000);
    expect(got.at(-1)).toMatchObject({ type: 'plan.status', status: 'DONE' });
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('emite step.action cuando cambia la acción del paso en marcha, y null al terminar', async () => {
    const t = await setup();
    const got: PlanStreamEvent[] = [];
    t.plans[0].status = 'RUNNING';
    t.steps[0].status = 'RUNNING';
    t.stream.stream(ME, t.plan.id, 2000).subscribe({ next: (e) => got.push(e) });
    await vi.advanceTimersByTimeAsync(2000);
    t.steps[0].currentAction = 'knowledge_context';
    await vi.advanceTimersByTimeAsync(2000);
    t.steps[0].currentAction = 'knowledge_context'; // sin cambio: nada
    await vi.advanceTimersByTimeAsync(2000);
    t.steps[0].status = 'DONE';
    await vi.advanceTimersByTimeAsync(2000);
    const actions = got.filter((e) => e.type === 'step.action').map((e) => [e.stepOrder, e.action]);
    expect(actions).toEqual([
      [1, 'knowledge_context'],
      [1, null],
    ]);
  });

  it('fusiona el Subject local sin duplicarlo con el sondeo', async () => {
    const t = await setup();
    const got: PlanStreamEvent[] = [];
    const sub = t.stream.stream(ME, t.plan.id, 2000).subscribe((e) => got.push(e));
    t.events.emit({ ...MINE, planId: t.plan.id, stepOrder: 1, type: 'wave.coordinated', status: 'CONTINUE' });
    t.events.emit({ ...MINE, planId: 'otro', type: 'plan.status', status: 'RUNNING' });
    t.plans[0].status = 'APPROVED';
    t.events.emit({ ...MINE, planId: t.plan.id, type: 'plan.status', status: 'APPROVED' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(got.map((e) => [e.type, e.status])).toEqual([
      ['wave.coordinated', 'CONTINUE'],
      ['plan.status', 'APPROVED'],
    ]);
    sub.unsubscribe();
  });

  it('el stream global ve planes nuevos y no cierra; al desuscribir no quedan timers', async () => {
    const t = await setup();
    const got: PlanStreamEvent[] = [];
    let done = false;
    const sub = t.stream.stream(ME, undefined, 2000).subscribe({ next: (e) => got.push(e), complete: () => (done = true) });
    await vi.advanceTimersByTimeAsync(2000);
    t.plans[0].status = 'DONE';
    await vi.advanceTimersByTimeAsync(2000);
    expect(got.map((e) => e.status)).toEqual(['DONE']);
    expect(done).toBe(false);
    sub.unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
    const before = t.prisma.agentPlan.findMany.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.prisma.agentPlan.findMany.mock.calls.length).toBe(before);
  });

  it('el stream de un plan se completa si un tick ya no lo encuentra', async () => {
    const t = await setup();
    let done = false;
    t.stream.stream(ME, t.plan.id, 2000).subscribe({ complete: () => (done = true) });
    await vi.advanceTimersByTimeAsync(2000);
    expect(done).toBe(false);
    t.plans.length = 0;
    await vi.advanceTimersByTimeAsync(2000);
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lo de otra persona o de otra empresa no sale, ni por la memoria ni por la base; quien aprueba ve lo de su empresa', async () => {
    const t = await setup();
    const seen = (v: Parameters<typeof t.stream.stream>[0]) => {
      const got: PlanStreamEvent[] = [];
      const sub = t.stream.stream(v, undefined, 2000).subscribe((e) => got.push(e));
      return { got, sub };
    };
    const other = seen({ ...ME, userId: 'otra' });
    const approver = seen({ ...viewer('ia.aprobar'), userId: 'otra' });
    const foreign = seen({ ...viewer('ia.aprobar'), tenantId: 'ajena' });
    await vi.advanceTimersByTimeAsync(0);
    t.events.emit({ ...MINE, planId: t.plan.id, stepOrder: 1, type: 'step.status', status: 'RUNNING' });
    expect(other.got).toEqual([]);
    expect(foreign.got).toEqual([]);
    expect(approver.got).toHaveLength(1);
    // Ni la empresa ni la persona llegan al navegador.
    expect(Object.keys(approver.got[0]).sort()).toEqual(['at', 'planId', 'status', 'stepOrder', 'type']);
    t.plans[0].status = 'RUNNING';
    await vi.advanceTimersByTimeAsync(2000);
    expect(other.got).toEqual([]);
    expect(approver.got.at(-1)).toMatchObject({ type: 'step.status' });
    for (const s of [other, approver, foreign]) s.sub.unsubscribe();
  });
});
