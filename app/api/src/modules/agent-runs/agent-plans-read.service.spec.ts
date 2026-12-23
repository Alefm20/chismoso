import { Logger, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AgentPlansReadService, reportView, stepView } from './agent-plans-read.service.js';
import { fakeTenantDb, PERSON, viewer } from '../../core/prisma/fake-tenant-db.js';

const ME = viewer('ia.usar');

const plan = { id: 'p1', title: 'T', status: 'RUNNING', steps: [{ order: 1, wave: 1, subagentType: 'a', title: 's', instructions: 'i', tools: [], skills: [], dependsOn: [], status: 'DONE', report: { status: 'DONE', summary: 'ok', findings: ['f'], refs: { KnowledgeNode: ['c1'] }, outOfScope: [], extra: 1 }, claudeCalls: 1, tokensUsed: 5, startedAt: null, finishedAt: null, error: null }] };

function setup() {
  const prisma = {
    assistantSession: { findFirst: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === 's1' ? { scope: 'summary' } : null)) },
    agentPlan: { findMany: vi.fn(async () => [plan]), count: vi.fn(async () => 1), findFirst: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === 'p1' ? plan : null)) },
    agentPlanStep: { findMany: vi.fn(async () => [{ planId: 'p1', order: 1, wave: 1, subagentType: 'a', title: 's', status: 'RUNNING', startedAt: null, plan: { id: 'p1', title: 'T' } }]) },
  };
  return { prisma, s: new AgentPlansReadService(fakeTenantDb(prisma)) };
}

describe('AgentPlansReadService', () => {
  it('deriva el scope de la sesión o «agent»', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { s } = setup();
    expect(await s.scopeFor(ME, 's1')).toEqual({ scope: 'summary', sessionId: 's1' });
    expect(await s.scopeFor(ME, 'nope')).toEqual({ scope: 'agent' });
    expect(await s.scopeFor(ME)).toEqual({ scope: 'agent' });
  });
  it('lista filtrando por active/sessionId, más reciente primero y paginada', async () => {
    const { s, prisma } = setup();
    const r = await s.list(ME, { active: 'true', sessionId: 's1', limit: 5, offset: 10 });
    expect(prisma.agentPlan.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: { in: ['PROPOSED', 'APPROVED', 'RUNNING'] }, sessionId: 's1', userId: PERSON }, orderBy: { createdAt: 'desc' }, skip: 10, take: 5 }));
    expect(r).toMatchObject({ total: 1, limit: 5, offset: 10 });
    expect(r.items[0].steps[0]).not.toHaveProperty('instructions');
  });
  it('get devuelve el informe resumido y 404 si no existe', async () => {
    const { s } = setup();
    const p = await s.get(ME, 'p1');
    expect(p.steps[0].report).toEqual({ status: 'DONE', summary: 'ok', findings: ['f'], refs: { KnowledgeNode: ['c1'] }, outOfScope: [] });
    await expect(s.get(ME, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });
  it('activity: pasos RUNNING/QUEUED y planes APPROVED/RUNNING', async () => {
    const { s, prisma } = setup();
    const a = await s.activity(ME);
    expect(prisma.agentPlanStep.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: { in: ['RUNNING', 'QUEUED'] }, plan: { userId: PERSON } } }));
    expect(prisma.agentPlan.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: { in: ['APPROVED', 'RUNNING'] }, userId: PERSON } }));
    expect(a.steps[0]).toMatchObject({ planId: 'p1', planTitle: 'T', status: 'RUNNING' });
  });
  it('reportView acota refs (lista blanca, 50 ids), outOfScope (10, params 500) y error', () => {
    const r = reportView({ status: 'DONE', summary: 's', refs: { KnowledgeNode: Array.from({ length: 80 }, (_, i) => `c${i}`), Evil: ['x'] }, outOfScope: Array.from({ length: 15 }, () => ({ tool: 't', params: { a: 'x'.repeat(900) }, reason: 'r' })) })!;
    expect(Object.keys(r.refs)).toEqual(['KnowledgeNode']);
    expect(r.refs.KnowledgeNode).toHaveLength(50);
    expect(r.outOfScope).toHaveLength(10);
    expect(r.outOfScope[0].params).toHaveLength(500);
    expect(stepView({ ...plan.steps[0], error: 'e'.repeat(2000) }, true).error).toHaveLength(1000);
  });
  it('el registro de acciones da el nombre limpio, también el guardado con el prefijo antiguo', () => {
    const actions = ['mcp__findwork__knowledge_context', 'mcp__chismoso__system_health', 'WebSearch'].map((tool, i) => ({ id: `a${i}`, tool, startedAt: null }));
    expect(stepView({ ...plan.steps[0], actions }, true).actions!.map((a: { tool: string }) => a.tool)).toEqual(['knowledge_context', 'system_health', 'WebSearch']);
  });
  it('scopeFor avisa con Logger.warn si la sesión no existe o la BD falla', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    warn.mockClear();
    const { s, prisma } = setup();
    await s.scopeFor(ME, 'nope');
    prisma.assistantSession.findFirst.mockRejectedValueOnce(new Error('db caída'));
    await s.scopeFor(ME, 's1');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1][0])).toContain('db caída');
    warn.mockRestore();
  });
  it('reportView tolera informes vacíos', () => expect(reportView(null)).toBeNull());
});

describe('stepView · registro de acciones', () => {
  const s = { order: 1, wave: 1, subagentType: 'researcher', title: 't', status: 'RUNNING', report: null, claudeCalls: 0, tokensUsed: 0, startedAt: null, finishedAt: null, error: null };
  const a = { id: 'a1', stepId: 'x', toolUseId: 'tu0', tool: 'knowledge_context', input: '{}', result: 'ok', ok: true, startedAt: new Date(0), finishedAt: new Date(1) };
  it('el detalle devuelve actions sin campos internos', () => {
    expect(stepView({ ...s, actions: [a] }, true).actions).toEqual([{ id: 'a1', tool: 'knowledge_context', input: '{}', result: 'ok', ok: true, startedAt: new Date(0), finishedAt: new Date(1) }]);
  });
  it('la lista no incluye actions', () => {
    expect(stepView({ ...s, actions: [a] }, false)).not.toHaveProperty('actions');
  });
});
