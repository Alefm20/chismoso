import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { createAgentProposals, suggestionToProposal } from './agent-proposals.js';
import { proposalHash, ProposalsService, PROPOSAL_TTL_MS } from './proposals.service.js';
import { PROPOSAL_ACTIONS } from './proposal-actions.js';
import { fakeTenantDb, PERSON, viewer, WHO } from '../../../core/prisma/fake-tenant-db.js';

const ME = viewer('ia.usar', 'ia.aprobar');

const ITEM = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000d1';
const RUN = '00000000-0000-4000-8000-0000000000a1';
const sug = (type: string, refs: Record<string, string> = {}) => ({ type, title: `t ${type}`, reason: 'porque sí', refs });

// Hoy ningún agente puede sugerir una acción del catálogo real: acción de
// ejemplo, con efectos y sugerible, para probar el mecanismo.
const demo = {
  effects: true,
  suggestedByAgent: true,
  permission: 'ia.usar',
  schema: z.object({ itemId: z.string().uuid() }).strict(),
  prepare: vi.fn(async (p: { itemId: string }) => ({ summary: `Hacer algo con ${p.itemId}`, risk: 'write' as const })),
  execute: vi.fn(async (_p: unknown, _ctx: { fromAgentRun?: boolean }) => ({ ok: true })),
};
const actions = PROPOSAL_ACTIONS as Record<string, unknown>;
beforeEach(() => {
  vi.clearAllMocks();
  actions.demo_action = demo;
});
afterEach(() => void delete actions.demo_action);

function deps(existing: { id: string }[] = []) {
  let n = 0;
  const prisma = {
    actionProposal: {
      findFirst: vi.fn().mockImplementation(() => Promise.resolve(existing.shift() ?? null)),
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: `p${++n}`, createdAt: new Date(), status: 'PENDING', ...data })),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  return { prisma, audit, d: { db: fakeTenantDb(prisma), audit: audit as never } };
}

// Acciones reales que un agente puede sugerir. Añadir una aquí es una decisión: se
// propone sin que la persona la haya pedido.
const AGENT_MAY_SUGGEST: string[] = [];

/** Reglas del catálogo: valen para cualquier acción que añada un dominio. */
const actionProblems = (catalog: Record<string, unknown>) =>
  Object.entries(catalog).flatMap(([name, action]) => [
    ...(/^[a-z]+(_[a-z0-9]+)*$/.test(name) ? [] : [`${name}: no es snake_case`]),
    ...(/send|approve|confirm|delete/i.test(name) ? [`${name}: envía, aprueba, confirma o borra`] : []),
    ...((action as { suggestedByAgent?: boolean }).suggestedByAgent && !AGENT_MAY_SUGGEST.includes(name) ? [`${name}: la puede sugerir un agente y no está en la lista`] : []),
  ]);

describe('suggestionToProposal (AC11 · DEC-103)', () => {
  it('mapea solo las acciones que un agente puede sugerir', () => {
    expect(suggestionToProposal(sug('demo_action', { itemId: ITEM }))).toEqual({ tool: 'demo_action', params: { itemId: ITEM } });
  });

  it('cancel_plan, `other` y nombres desconocidos o heredados se quedan como sugerencia', () => {
    for (const t of ['cancel_plan', 'other', 'no_existe', 'constructor', '__proto__']) expect(suggestionToProposal(sug(t, { planId: ITEM })), t).toBeNull();
  });

  it('el catálogo real cumple las reglas: snake_case, nada que envíe, apruebe, confirme o borre, y sugeribles solo las de la lista', () => {
    delete actions.demo_action;
    expect(Object.keys(PROPOSAL_ACTIONS)).toContain('cancel_plan');
    expect(actionProblems(PROPOSAL_ACTIONS)).toEqual([]);
  });

  it('las reglas dejan añadir acciones y detectan las que no valen', () => {
    expect(actionProblems({ create_product: {}, set_rate: { suggestedByAgent: false } })).toEqual([]);
    for (const name of ['createProduct', 'send_mail', 'approve_plan', 'confirm_match', 'delete_offer']) expect(actionProblems({ [name]: {} }), name).toHaveLength(1);
    expect(actionProblems({ create_product: { suggestedByAgent: true } })).toHaveLength(1);
  });
});

describe('createAgentProposals', () => {
  it('crea una ActionProposal PENDING de 24 h con hash, origen del run y auditoría AGENT', async () => {
    const { d, prisma, audit } = deps();
    const before = Date.now();
    const out = await createAgentProposals(d, WHO, RUN, [sug('demo_action', { itemId: ITEM })]);
    expect(out).toEqual([{ index: 0, proposalId: 'p1', created: true }]);
    const data = prisma.actionProposal.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ userId: PERSON, tool: 'demo_action', sessionId: `agent-run:${RUN}`, risk: 'write' });
    expect(data.hash).toBe(proposalHash('demo_action', data.params));
    expect(data.expiresAt.getTime() - before).toBeGreaterThanOrEqual(PROPOSAL_TTL_MS - 1000);
    expect(data.summary).toContain(ITEM);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ ...WHO, actorType: 'AGENT', action: 'assistant.proposal.created', after: expect.objectContaining({ runId: RUN, origin: 'AGENT' }) }), expect.anything());
  });

  it('ids no válidos o ausentes: sin propuesta', async () => {
    const { d, prisma } = deps();
    expect(await createAgentProposals(d, WHO, RUN, [sug('demo_action', { itemId: 'nope' }), sug('demo_action')])).toEqual([]);
    expect(prisma.actionProposal.create).not.toHaveBeenCalled();
  });

  it('deduplica: si ya hay una pendiente vigente con el mismo tool+params no crea otra', async () => {
    const { d, prisma } = deps([{ id: 'previa' }]);
    const out = await createAgentProposals(d, WHO, RUN, [sug('demo_action', { itemId: ITEM })]);
    expect(out).toEqual([{ index: 0, proposalId: 'previa', created: false }]);
    expect(prisma.actionProposal.create).not.toHaveBeenCalled();
    expect(prisma.actionProposal.findFirst.mock.calls[0][0].where).toMatchObject({ userId: PERSON, status: 'PENDING', hash: proposalHash('demo_action', { itemId: ITEM }) });
  });

  it('dos sugerencias iguales en el mismo run dan una sola propuesta', async () => {
    const { d, prisma } = deps();
    prisma.actionProposal.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'p1' });
    const out = await createAgentProposals(d, WHO, RUN, [sug('demo_action', { itemId: ITEM }), sug('demo_action', { itemId: ITEM })]);
    expect(out.map((o) => o.proposalId)).toEqual(['p1', 'p1']);
    expect(prisma.actionProposal.create).toHaveBeenCalledTimes(1);
  });

  it('si preparar falla (el dato ya no existe), esa sugerencia queda sin propuesta y las demás siguen', async () => {
    const { d } = deps();
    demo.prepare.mockRejectedValueOnce(new NotFoundException());
    const out = await createAgentProposals(d, WHO, RUN, [sug('demo_action', { itemId: ITEM }), sug('demo_action', { itemId: OTHER })]);
    expect(out).toEqual([{ index: 1, proposalId: 'p1', created: true }]);
  });
});

describe('ProposalsService.confirm · parada de emergencia (AC14)', () => {
  function build(tool: string, params: Record<string, unknown>, extra: Record<string, unknown> = {}, stopped = true) {
    const row = { id: 'p1', userId: PERSON, status: 'PENDING', tool, params, hash: proposalHash(tool, params), expiresAt: new Date(Date.now() + 1e6), result: null, summary: 's', sessionId: null, ...extra };
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      actionProposal: {
        findFirst: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...row, ...data })),
      },
    };
    const settings = { assertEffectsAllowed: stopped ? vi.fn().mockRejectedValue(new ForbiddenException({ reason: 'kill_switch' })) : vi.fn().mockResolvedValue(undefined) };
    const cancel = vi.fn().mockResolvedValue({});
    const svc = new ProposalsService(fakeTenantDb(prisma), { record: vi.fn() } as never, settings as never, {} as never, undefined, { get: () => ({ cancel }) } as never);
    return { svc, prisma, settings, cancel };
  }

  it('una acción con efectos con la parada activa: 403 kill_switch, sigue PENDING y no se ejecuta', async () => {
    const { svc, prisma, settings } = build('demo_action', { itemId: ITEM });
    await expect(svc.confirm(ME, 'p1', 'web')).rejects.toBeInstanceOf(ForbiddenException);
    expect(settings.assertEffectsAllowed).toHaveBeenCalledWith(WHO, 'assistant.proposal.confirm', { type: 'PERSON', id: PERSON });
    expect(prisma.actionProposal.updateMany).not.toHaveBeenCalled();
    expect(demo.execute).not.toHaveBeenCalled();
  });

  it('cancel_plan (acción interna de la persona) se confirma aunque la parada esté activa', async () => {
    const { svc, settings, cancel } = build('cancel_plan', { planId: ITEM });
    await svc.confirm(ME, 'p1', 'web');
    expect(settings.assertEffectsAllowed).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledWith(ME, ITEM);
  });

  it.each([
    [`agent-run:${RUN}`, true],
    [ITEM, false],
  ])('origen %s: lo que lanza la acción cuenta como del agente = %s (AC11)', async (sessionId, fromAgentRun) => {
    const { svc } = build('demo_action', { itemId: ITEM }, { sessionId }, false);
    await svc.confirm(ME, 'p1', 'web');
    expect(demo.execute.mock.calls[0][1]).toMatchObject({ fromAgentRun });
  });
});
