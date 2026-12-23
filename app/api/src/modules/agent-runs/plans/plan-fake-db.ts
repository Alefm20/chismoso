// Solo para tests: base en memoria con lo justo que usan AgentPlansService y el orquestador.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { TENANT } from '../../../core/prisma/fake-tenant-db.js';

export function planFakeDb() {
  const plans: Record<string, any>[] = [];
  const steps: Record<string, any>[] = [];
  const actions: Record<string, any>[] = [];
  const proposals: Record<string, any>[] = [];
  const notifications: Record<string, any>[] = [];
  const audits: Record<string, any>[] = [];
  let seq = 0;
  const id = (p: string) => `${p}${++seq}`;

  const match = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v) return v.in.includes(row[k]);
        if ('gte' in v) return row[k] >= v.gte;
        if ('lt' in v) return row[k] < v.lt;
        if ('gt' in v) return row[k] > v.gt;
        return true;
      }
      return row[k] === v;
    });
  const apply = (row: any, data: any) => {
    for (const [k, v] of Object.entries(data)) row[k] = (v as any)?.increment !== undefined ? (row[k] ?? 0) + (v as any).increment : (v as any)?.decrement !== undefined ? (row[k] ?? 0) - (v as any).decrement : v;
    if ('hash' in row) row.updatedAt = new Date();
    return row;
  };
  const withSteps = (p: any) => ({ ...p, steps: steps.filter((s) => s.planId === p.id).sort((a, b) => a.order - b.order).map((s) => ({ ...s })) });

  const prisma: any = {
    agentPlan: {
      create: vi.fn(async ({ data }: any) => {
        const { steps: nested, ...rest } = data;
        const p = { id: randomUUID(), tenantId: TENANT, userId: null, approvedBy: null, status: 'PROPOSED', claudeCalls: 0, tokensUsed: 0, summary: null, error: null, approvedAt: null, rejectedAt: null, startedAt: null, finishedAt: null, createdAt: new Date(), updatedAt: new Date(), ...rest };
        plans.push(p);
        for (const s of nested.create) steps.push({ id: id('step'), tenantId: TENANT, planId: p.id, status: 'PENDING', report: null, claudeCalls: 0, tokensUsed: 0, error: null, startedAt: null, finishedAt: null, ...s });
        return withSteps(p);
      }),
      findUnique: vi.fn(async ({ where }: any) => {
        const p = plans.find((x) => x.id === where.id);
        return p ? withSteps(p) : null;
      }),
      findFirst: vi.fn(async ({ where }: any) => {
        const p = plans.find((x) => match(x, where));
        return p ? withSteps(p) : null;
      }),
      findMany: vi.fn(async ({ where }: any = {}) => plans.filter((p) => match(p, where)).map(withSteps)),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const rows = plans.filter((p) => match(p, where));
        rows.forEach((r) => apply(r, data));
        return { count: rows.length };
      }),
      update: vi.fn(async ({ where, data }: any) => withSteps(apply(plans.find((p) => p.id === where.id)!, data))),
      aggregate: vi.fn(async ({ where }: any) => {
        const rows = plans.filter((p) => match(p, where));
        return { _sum: { claudeCalls: rows.reduce((a, r) => a + r.claudeCalls, 0), tokensUsed: rows.reduce((a, r) => a + r.tokensUsed, 0) } };
      }),
    },
    agentPlanStep: {
      count: vi.fn(async ({ where }: any) => steps.filter((s) => match(s, where)).length),
      findMany: vi.fn(async ({ where }: any) => steps.filter((s) => match(s, where)).map((s) => ({ ...s, plan: { ...plans.find((p) => p.id === s.planId) } }))),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const rows = steps.filter((s) => match(s, where));
        rows.forEach((r) => apply(r, data));
        return { count: rows.length };
      }),
      update: vi.fn(async ({ where, data }: any) => ({ ...apply(steps.find((s) => s.id === where.id)!, data) })),
    },
    agentPlanStepAction: {
      create: vi.fn(async ({ data }: any) => {
        const a = { id: id('act'), ok: null, result: null, finishedAt: null, startedAt: new Date(), ...data };
        actions.push(a);
        return a;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const rows = actions.filter((a) => match(a, where));
        rows.forEach((r) => apply(r, data));
        return { count: rows.length };
      }),
    },
    agentRun: { aggregate: vi.fn(async () => ({ _sum: { claudeCalls: 0, tokensUsed: 0 } })) },
    actionProposal: {
      count: vi.fn(async ({ where }: any) => proposals.filter((p) => match(p, where)).length),
      findFirst: vi.fn(async ({ where }: any) => proposals.find((p) => match(p, where)) ?? null),
      create: vi.fn(async ({ data }: any) => {
        const p = { id: id('prop'), status: 'PENDING', ...data };
        proposals.push(p);
        return p;
      }),
    },
  };
  prisma.$executeRaw = vi.fn(async () => 0);
  const audit = { record: vi.fn(async (e: any) => void audits.push(e)) };
  const notifications_ = {
    notify: vi.fn(async (who: any, input: any) => {
      const n = { ...input, userId: who.userId };
      if (n.dedupeKey && notifications.some((x) => x.dedupeKey === n.dedupeKey)) return null;
      notifications.push(n);
      return n;
    }),
  };
  return { prisma, plans, steps, actions, proposals, notifications, audits, audit, notificationsService: notifications_ };
}
