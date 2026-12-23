import { BadRequestException, ConflictException, GoneException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentPlansService } from './agent-plans.service.js';
import { fixtureTemplatesDir, validInput } from './plan-fixtures.js';
import { planFakeDb } from './plan-fake-db.js';
import { planHash } from './plan-hash.js';
import { PlanEventsService } from './plan-events.service.js';
import { PlanProcesses } from './plan-processes.js';

function setup() {
  const db = planFakeDb();
  const events = new PlanEventsService();
  const service = new AgentPlansService(db.prisma, db.audit as never, events, new PlanProcesses(), fixtureTemplatesDir());
  return { ...db, service, events };
}

const rejects = async (p: Promise<unknown>, msg: RegExp) => {
  const err = await p.then(() => null, (e: Error) => e);
  expect(err).toBeInstanceOf(BadRequestException);
  expect(String((err as Error).message) + JSON.stringify((err as BadRequestException).getResponse())).toMatch(msg);
};

describe('AgentPlansService.createProposed', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => void (t = setup()));

  it('crea el plan PROPOSED con hash, caducidad 24 h y tools de cada subagente', async () => {
    const plan = await t.service.createProposed(validInput());
    expect(plan.status).toBe('PROPOSED');
    expect(plan.steps).toHaveLength(3);
    expect(plan.steps[0].tools).toContain('run_osm_search');
    expect(plan.steps[1].tools).toEqual([]);
    expect(plan.steps[0].skills).toEqual(['buscar-empleadores']);
    const ms = plan.expiresAt.getTime() - Date.now();
    expect(ms).toBeGreaterThan(23.9 * 3600_000);
    expect(ms).toBeLessThanOrEqual(24 * 3600_000);
    expect(plan.hash).toBe(planHash(plan as never));
    expect(t.audits.map((a) => [a.entityType, a.action])).toEqual([['AgentPlan', 'agent_plan.proposed']]);
  });

  it('falla claro si la skill no tiene plan.md', async () => {
    await rejects(t.service.createProposed({ ...validInput(), skill: 'buscar-empleos' }), /plan\.md/);
  });
  it('rechaza una skill con traversal', async () => {
    await rejects(t.service.createProposed({ ...validInput(), skill: '../x' }), /plan\.md/);
    await rejects(t.service.createProposed({ ...validInput(), skill: '../buscar-empleadores' }), /plan\.md/);
  });
  it('rechaza un subagente fuera de la plantilla', async () => {
    const i = validInput();
    i.steps[1].subagentType = 'clasificador-clientes';
    await rejects(t.service.createProposed(i), /clasificador-clientes/);
  });
  it('rechaza más de 2 pasos por ola', async () => {
    const i = validInput();
    i.steps[2] = { ...i.steps[2], wave: 1, dependsOn: [] };
    await rejects(t.service.createProposed(i), /ola 1/);
  });
  it('rechaza dependencias que no son de olas anteriores', async () => {
    const i = validInput();
    i.steps[1].dependsOn = [1];
    await rejects(t.service.createProposed(i), /depende/);
  });
  it('rechaza un tope o una tool de limits fuera de la plantilla', async () => {
    await rejects(t.service.createProposed({ ...validInput(), limits: { run_osm_search: 4 } }), /run_osm_search/);
    await rejects(t.service.createProposed({ ...validInput(), limits: { send_mail: 1 } }), /send_mail/);
  });
  it('rechaza un presupuesto mayor que el de la plantilla', async () => {
    await rejects(t.service.createProposed({ ...validInput(), budget: { maxClaudeCalls: 7, maxTurnsPerStep: 10, maxMinutes: 30 } }), /maxClaudeCalls/);
  });
});

describe('AgentPlansService.approve/reject/cancel', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => void (t = setup()));

  it('aprueba con el hash correcto', async () => {
    const p = await t.service.createProposed(validInput());
    const a = await t.service.approve(p.id, p.hash);
    expect(a.status).toBe('APPROVED');
    expect(a.approvedAt).toBeInstanceOf(Date);
    expect(t.audits.at(-1)).toMatchObject({ entityType: 'AgentPlan', entityId: p.id, action: 'agent_plan.approved' });
  });
  it('rechaza un hash erróneo', async () => {
    const p = await t.service.createProposed(validInput());
    await expect(t.service.approve(p.id, 'x'.repeat(64))).rejects.toBeInstanceOf(ConflictException);
    expect(t.plans[0].status).toBe('PROPOSED');
  });
  it('rechaza si el plan cambió en BD tras proponerlo', async () => {
    const p = await t.service.createProposed(validInput());
    t.steps[0].instructions = 'otra cosa';
    await expect(t.service.approve(p.id, p.hash)).rejects.toBeInstanceOf(ConflictException);
  });
  it('rechaza un plan caducado y lo marca EXPIRED', async () => {
    const p = await t.service.createProposed(validInput());
    t.plans[0].expiresAt = new Date(Date.now() - 1000);
    await expect(t.service.approve(p.id, p.hash)).rejects.toBeInstanceOf(GoneException);
    expect(t.plans[0].status).toBe('EXPIRED');
  });
  it('un plan ya marcado EXPIRED da 410 (no 409) al aprobar', async () => {
    const p = await t.service.createProposed(validInput());
    t.plans[0].status = 'EXPIRED';
    await expect(t.service.approve(p.id, p.hash)).rejects.toBeInstanceOf(GoneException);
  });
  it('createProposed audita al actor indicado', async () => {
    await t.service.createProposed(validInput(), 'PERSON');
    expect(t.audits[0]).toMatchObject({ actorType: 'PERSON', actorId: 'web' });
  });
  it('solo aprueba desde PROPOSED', async () => {
    const p = await t.service.createProposed(validInput());
    await t.service.approve(p.id, p.hash);
    await expect(t.service.approve(p.id, p.hash)).rejects.toBeInstanceOf(ConflictException);
  });
  it('reject pasa a REJECTED con traza', async () => {
    const p = await t.service.createProposed(validInput());
    expect((await t.service.reject(p.id)).status).toBe('REJECTED');
    expect(t.audits.at(-1)).toMatchObject({ action: 'agent_plan.rejected' });
    await expect(t.service.reject(p.id)).rejects.toBeInstanceOf(ConflictException);
  });
  it('cancel marca pasos PENDING/QUEUED como CANCELLED y mata los procesos del plan', async () => {
    const p = await t.service.createProposed(validInput());
    await t.service.approve(p.id, p.hash);
    t.steps[0].status = 'QUEUED';
    t.steps[1].status = 'DONE';
    const ac = new AbortController();
    (t.service as unknown as { processes: PlanProcesses }).processes.register(p.id, t.steps[0].id, ac);
    const c = await t.service.cancel(p.id);
    expect(c.status).toBe('CANCELLED');
    expect(t.steps.map((s) => s.status)).toEqual(['CANCELLED', 'DONE', 'CANCELLED']);
    expect(ac.signal.aborted).toBe(true);
    expect(t.audits.at(-1)).toMatchObject({ action: 'agent_plan.cancelled' });
  });
  it('cancel avisa al worker por plan_cancel (RISK-024)', async () => {
    const db = planFakeDb();
    const notify = vi.fn(async () => undefined);
    const svc = new AgentPlansService(db.prisma, db.audit as never, new PlanEventsService(), new PlanProcesses(), fixtureTemplatesDir(), { notify } as never);
    const p = await svc.createProposed(validInput());
    await svc.cancel(p.id);
    expect(notify).toHaveBeenCalledWith('plan_cancel', p.id);
  });
});
