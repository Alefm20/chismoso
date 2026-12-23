import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentPlansService } from './agent-plans.service.js';
import { fixtureTemplatesDir, validInput } from './plan-fixtures.js';
import { planFakeDb } from './plan-fake-db.js';
import { PlanEventsService } from './plan-events.service.js';
import { PlanProcesses } from './plan-processes.js';
import { PlanStreamService, type PlanStreamEvent } from './plan-stream.service.js';

async function setup() {
  const db = planFakeDb();
  const events = new PlanEventsService();
  const plans = new AgentPlansService(db.prisma, db.audit as never, events, new PlanProcesses(), fixtureTemplatesDir());
  const plan = await plans.createProposed(validInput());
  const stream = new PlanStreamService(db.prisma, events);
  return { ...db, events, plan, stream };
}

describe('PlanStreamService', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('emite al cambiar el plan y los pasos en la BD (otro proceso) y cierra al quedar terminal', async () => {
    const t = await setup();
    const got: PlanStreamEvent[] = [];
    let done = false;
    t.stream.stream(t.plan.id, 2000).subscribe({ next: (e) => got.push(e), complete: () => (done = true) });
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
    t.stream.stream(t.plan.id, 2000).subscribe({ next: (e) => got.push(e) });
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
    const sub = t.stream.stream(t.plan.id, 2000).subscribe((e) => got.push(e));
    t.events.emit({ planId: t.plan.id, stepOrder: 1, type: 'wave.coordinated', status: 'CONTINUE' });
    t.events.emit({ planId: 'otro', type: 'plan.status', status: 'RUNNING' });
    t.plans[0].status = 'APPROVED';
    t.events.emit({ planId: t.plan.id, type: 'plan.status', status: 'APPROVED' });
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
    const sub = t.stream.stream(undefined, 2000).subscribe({ next: (e) => got.push(e), complete: () => (done = true) });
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
    t.stream.stream(t.plan.id, 2000).subscribe({ complete: () => (done = true) });
    await vi.advanceTimersByTimeAsync(2000);
    expect(done).toBe(false);
    t.plans.length = 0;
    await vi.advanceTimersByTimeAsync(2000);
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
