import { describe, expect, it } from 'vitest';
import { ClaudeStreamParser } from '../../assistant/runtime/claude-stream.parser.js';
import { planView } from '../agent-plans-read.service.js';
import { AgentPlansService } from './agent-plans.service.js';
import { planFakeDb } from './plan-fake-db.js';
import { fixtureTemplatesDir, validInput } from './plan-fixtures.js';
import { PlanEventsService } from './plan-events.service.js';
import { PlanProcesses } from './plan-processes.js';
import { fakeTenantDb, viewer, WHO } from '../../../core/prisma/fake-tenant-db.js';

describe('propose_plan → bloque plan → approve', () => {
  it('el bloque lleva id y hash del plan y approve(id, hash) funciona', async () => {
    const db = planFakeDb();
    const svc = new AgentPlansService(fakeTenantDb(db.prisma), db.audit as never, new PlanEventsService(), new PlanProcesses(), fixtureTemplatesDir());
    const plan = await svc.createProposed(WHO, validInput());
    const parser = new ClaudeStreamParser();
    const events = [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'mcp__chismoso__propose_plan', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: JSON.stringify(planView(plan)) }] }] } },
    ].flatMap((e) => parser.push(JSON.stringify(e)));
    const block = events.find((e) => e.type === 'block');
    expect(block).toMatchObject({ type: 'block', kind: 'plan', data: { planId: plan.id, hash: plan.hash, title: plan.title, status: 'PROPOSED' } });
    const { planId, hash } = (block as unknown as { data: { planId: string; hash: string } }).data;
    expect((await svc.approve(viewer('ia.aprobar'), planId, hash)).status).toBe('APPROVED');
  });
});
