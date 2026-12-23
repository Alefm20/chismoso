import { BadRequestException, ConflictException, ForbiddenException, GoneException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AgentPlansController, MAX_SSE_CONNECTIONS } from './agent-plans.controller.js';
import { createAgentPlanSchema } from './agent-plans.schemas.js';
import { validInput } from './plans/plan-fixtures.js';
import { PERSON, TENANT } from '../../core/prisma/fake-tenant-db.js';
import type { RequestCtx } from '../../core/context/request-context.js';

const CTX = { tenantId: TENANT, userId: PERSON, permissions: new Set(['ia.usar']) } as unknown as RequestCtx;
const ME = { tenantId: TENANT, userId: PERSON, permissions: CTX.permissions };

const req = (client: 'web' | 'plugin') => ({ client }) as Request;
const body = () => {
  const { sessionId: _s, scope: _c, ...rest } = validInput();
  return rest;
};

function setup() {
  const plans = {
    createProposed: vi.fn(async (_who: unknown, i: { scope: string }) => ({ id: 'p1', ...i, steps: [] })),
    approve: vi.fn(async () => ({ id: 'p1', status: 'APPROVED' })),
    reject: vi.fn(async () => ({ id: 'p1', status: 'REJECTED' })),
    cancel: vi.fn(async () => ({ id: 'p1', status: 'CANCELLED' })),
  };
  const read = {
    scopeFor: vi.fn(async (_who: unknown, id?: string) => (id ? { scope: 'summary', sessionId: id } : { scope: 'agent' })),
    list: vi.fn(async () => ({ items: [], total: 0, limit: 20, offset: 0 })),
    get: vi.fn(async () => ({ id: 'p1' })),
    activity: vi.fn(async () => ({ steps: [], plans: [] })),
  };
  const stream = { stream: vi.fn() };
  const c = new AgentPlansController(plans as never, read as never, stream as never, { watch: () => () => undefined } as never);
  return { c, plans, read, stream };
}

describe('AgentPlansController', () => {
  it('crea el plan con el scope de la sesión y lo permite al plugin y a la web', async () => {
    const t = setup();
    const SID = '11111111-1111-4111-8111-111111111111';
    await t.c.create(CTX, { ...body(), sessionId: SID } as never, req('plugin'));
    expect(t.plans.createProposed).toHaveBeenCalledWith(ME, expect.objectContaining({ scope: 'summary', sessionId: SID, origin: 'CHAT' }), 'AGENT');
    await t.c.create(CTX, body() as never, req('web'));
    expect(t.plans.createProposed).toHaveBeenLastCalledWith(ME, expect.objectContaining({ scope: 'agent' }), 'PERSON');
  });

  it('aprobar, rechazar y cancelar: solo la web; el plugin recibe 403 y el servicio no se toca', async () => {
    const t = setup();
    const calls = [() => t.c.approve(CTX, 'p1', { hash: 'h' }, req('plugin')), () => t.c.reject(CTX, 'p1', req('plugin')), () => t.c.cancel(CTX, 'p1', req('plugin'))];
    for (const call of calls) await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.plans.approve).not.toHaveBeenCalled();
    expect(t.plans.reject).not.toHaveBeenCalled();
    expect(t.plans.cancel).not.toHaveBeenCalled();
    await t.c.approve(CTX, 'p1', { hash: 'h' }, req('web'));
    await t.c.reject(CTX, 'p1', req('web'));
    await t.c.cancel(CTX, 'p1', req('web'));
    expect(t.plans.approve).toHaveBeenCalledWith(ME, 'p1', 'h');
    expect(t.plans.cancel).toHaveBeenCalledWith(ME, 'p1');
  });

  it('propaga 409 y 410 del servicio', async () => {
    const t = setup();
    t.plans.approve.mockRejectedValueOnce(new ConflictException('hash'));
    await expect(t.c.approve(CTX, 'p1', { hash: 'x' }, req('web'))).rejects.toBeInstanceOf(ConflictException);
    t.plans.approve.mockRejectedValueOnce(new GoneException('caducado'));
    await expect(t.c.approve(CTX, 'p1', { hash: 'x' }, req('web'))).rejects.toBeInstanceOf(GoneException);
  });

  it('lectura y activity: el plugin puede leer pero no ve nada que decidir', async () => {
    const t = setup();
    expect(await t.c.activity(CTX)).toEqual({ steps: [], plans: [] });
    await t.c.get(CTX, 'p1');
    await t.c.list(CTX, { limit: 20, offset: 0 } as never);
    expect(t.read.list).toHaveBeenCalled();
  });

  it('SSE: escribe eventos, latido y limpia la suscripción al cerrar el cliente', async () => {
    vi.useFakeTimers();
    const t = setup();
    const subject = new Subject<unknown>();
    t.stream.stream.mockReturnValue(subject.asObservable());
    const written: string[] = [];
    let onClose: () => void = () => undefined;
    const res = {
      writableEnded: false,
      status: vi.fn(),
      setHeader: vi.fn(),
      flushHeaders: vi.fn(),
      write: (s: string) => void written.push(s),
      end: vi.fn(),
      on: (ev: string, fn: () => void) => void (ev === 'close' && (onClose = fn)),
    } as unknown as Response;
    await t.c.planEvents(CTX, 'p1', req('web'), res);
    subject.next({ planId: 'p1', type: 'plan.status', status: 'RUNNING', at: 'x' });
    expect(written.join('')).toContain('event: plan.status');
    vi.advanceTimersByTime(30_000);
    expect(written.join('')).toContain(': ping');
    expect(subject.observed).toBe(true);
    onClose();
    expect(subject.observed).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('SSE: 404 antes de abrir el stream si el plan no existe', async () => {
    const t = setup();
    t.read.get.mockRejectedValueOnce(new NotFoundException('plan no encontrado'));
    const flush = vi.fn();
    const res = { flushHeaders: flush, setHeader: vi.fn(), status: vi.fn() } as unknown as Response;
    await expect(t.c.planEvents(CTX, 'p1', req('web'), res)).rejects.toBeInstanceOf(NotFoundException);
    expect(flush.mock.calls).toHaveLength(0);
    expect(t.stream.stream.mock.calls).toHaveLength(0);
  });

  it('SSE: máximo 20 conexiones simultáneas; la 21.ª recibe 503 y al cerrar se libera hueco', async () => {
    vi.useFakeTimers();
    const t = setup();
    t.stream.stream.mockImplementation(() => new Subject<unknown>().asObservable());
    const closers: (() => void)[] = [];
    const mkRes = () =>
      ({ writableEnded: false, status: vi.fn(), setHeader: vi.fn(), flushHeaders: vi.fn(), write: vi.fn(), end: vi.fn(), on: (_e: string, fn: () => void) => void closers.push(fn) }) as unknown as Response;
    for (let i = 0; i < MAX_SSE_CONNECTIONS; i++) await t.c.planEvents(CTX, 'p1', req('web'), mkRes());
    await expect(t.c.planEvents(CTX, 'p1', req('web'), mkRes())).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(() => t.c.allEvents(CTX, req('web'), mkRes())).toThrow(ServiceUnavailableException);
    closers[0]();
    await t.c.planEvents(CTX, 'p1', req('web'), mkRes());
    closers.forEach((c) => c());
    vi.useRealTimers();
  });

  it('create registra el actor real: web -> PERSON, plugin -> AGENT', async () => {
    const t = setup();
    await t.c.create(CTX, body() as never, req('web'));
    expect(t.plans.createProposed).toHaveBeenLastCalledWith(ME, expect.anything(), 'PERSON');
    await t.c.create(CTX, body() as never, req('plugin'));
    expect(t.plans.createProposed).toHaveBeenLastCalledWith(ME, expect.anything(), 'AGENT');
  });

  it('valida el body con zod: topes de tamaño y campos desconocidos', () => {
    expect(createAgentPlanSchema.safeParse(body()).success).toBe(true);
    const bad = (patch: object) => createAgentPlanSchema.safeParse({ ...body(), ...patch }).success;
    expect(bad({ title: 'x'.repeat(201) })).toBe(false);
    expect(bad({ origin: 'AGENT' })).toBe(false);
    expect(bad({ steps: [] })).toBe(false);
    expect(bad({ steps: Array.from({ length: 21 }, (_, i) => ({ ...validInput().steps[0], order: i + 1 })) })).toBe(false);
    expect(bad({ extra: 1 })).toBe(false);
    const steps = validInput().steps;
    expect(bad({ steps: [{ ...steps[0], instructions: 'x'.repeat(8001) }] })).toBe(false);
    expect(BadRequestException).toBeDefined();
  });
});
