import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { createAgentProposals, suggestionToProposal } from './agent-proposals.js';
import { proposalHash, ProposalsService, PROPOSAL_TTL_MS } from './proposals.service.js';
import { PROPOSAL_ACTIONS } from './proposal-actions.js';

const COMPANY = '00000000-0000-4000-8000-0000000000c1';
const DEF = '00000000-0000-4000-8000-0000000000d1';
const RUN = '00000000-0000-4000-8000-0000000000a1';
const sug = (type: string, refs: Record<string, string> = {}, over = {}) => ({ type, title: `t ${type}`, reason: 'porque sí', refs, ...over }) as never;

function deps(existing: { id: string }[] = []) {
  let n = 0;
  const prisma = {
    company: { findUnique: vi.fn().mockResolvedValue({ id: COMPANY, name: 'Acme' }) },
    searchDefinition: { findUnique: vi.fn().mockResolvedValue({ id: DEF, name: 'Backend Madrid' }) },
    actionProposal: {
      findFirst: vi.fn().mockImplementation(() => Promise.resolve(existing.shift() ?? null)),
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: `p${++n}`, createdAt: new Date(), status: 'PENDING', ...data })),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  const notifications = { notify: vi.fn().mockResolvedValue({}) };
  return { prisma, audit, notifications, d: { prisma: prisma as never, audit: audit as never, notifications: notifications as never } };
}

describe('suggestionToProposal (AC11 · DEC-103)', () => {
  it('mapea solo lo que tiene acción interna y ids válidos', () => {
    expect(suggestionToProposal(sug('create_company_target', { companyId: COMPANY }))).toMatchObject({ tool: 'create_company_target', params: { companyId: COMPANY } });
    expect(suggestionToProposal(sug('enrich_company', { companyId: COMPANY }))).toEqual({ tool: 'enrich_company', params: { companyId: COMPANY } });
    expect(suggestionToProposal(sug('trigger_search', { searchDefinitionId: DEF }))).toEqual({ tool: 'trigger_search', params: { searchDefinitionId: DEF } });
    expect(suggestionToProposal(sug('run_osm_search', { zone: 'Madrid', categories: 'restaurantes, bares' }))).toMatchObject({ tool: 'run_osm_search', params: { zone: 'Madrid' } });
  });
  it('nunca hay acción de envío ni de candidatura: draft_outreach, apply, other y resume_version se quedan como sugerencia', () => {
    for (const t of ['draft_outreach', 'apply', 'other', 'resume_version']) expect(suggestionToProposal(sug(t, { companyId: COMPANY }))).toBeNull();
    // B2: la única acción de correo es application_email (la propone el chat/plugin y la ejecuta la persona);
    // el agente autónomo nunca la sugiere.
    // S4: outreach_email (correo a un prospecto) tampoco lo puede sugerir el agente autónomo.
    // Paquete correo: discard_email_draft (descartar un borrador) tampoco lo sugiere el agente autónomo.
    expect(Object.keys(PROPOSAL_ACTIONS).filter((k) => /send|mail|outreach|apply/.test(k))).toEqual(['application_email', 'outreach_email', 'discard_email_draft']);
    expect(suggestionToProposal(sug('discard_email_draft', { draftId: COMPANY }))).toBeNull();
    expect(suggestionToProposal(sug('application_email', { draftId: COMPANY }))).toBeNull();
    expect(suggestionToProposal(sug('outreach_email', { draftId: COMPANY }))).toBeNull();
    expect(suggestionToProposal(sug('draft_outreach', { draftId: COMPANY, companyTargetId: COMPANY }))).toBeNull();
  });
  it('ids no válidos o ausentes: no se convierte', () => {
    expect(suggestionToProposal(sug('create_company_target', { companyId: 'nope' }))).toBeNull();
    expect(suggestionToProposal(sug('trigger_search', {}))).toBeNull();
    expect(suggestionToProposal(sug('run_osm_search', { zone: 'Madrid', categories: 'no-existe' }))).toBeNull();
  });
});

describe('createAgentProposals', () => {
  it('crea una ActionProposal PENDING de 24 h con hash, origen del run, auditoría AGENT y aviso APPROVAL_PENDING', async () => {
    const { d, prisma, audit, notifications } = deps();
    const before = Date.now();
    const out = await createAgentProposals(d, RUN, [sug('create_company_target', { companyId: COMPANY })]);
    expect(out).toEqual([{ index: 0, proposalId: 'p1', created: true }]);
    const data = prisma.actionProposal.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ tool: 'create_company_target', sessionId: `agent-run:${RUN}`, risk: 'write' });
    expect(data.hash).toBe(proposalHash('create_company_target', data.params));
    expect(data.expiresAt.getTime() - before).toBeGreaterThanOrEqual(PROPOSAL_TTL_MS - 1000);
    expect(data.summary).toContain('Acme');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ actorType: 'AGENT', action: 'assistant.proposal.created', after: expect.objectContaining({ runId: RUN, origin: 'AGENT' }) }));
    // Una sola notificación por run (la agregada la emite el run): aquí no hay una por propuesta.
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('deduplica: si ya hay una pendiente vigente con el mismo tool+params no crea otra ni avisa', async () => {
    const { d, prisma, notifications } = deps([{ id: 'previa' }]);
    const out = await createAgentProposals(d, RUN, [sug('enrich_company', { companyId: COMPANY })]);
    expect(out).toEqual([{ index: 0, proposalId: 'previa', created: false }]);
    expect(prisma.actionProposal.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(prisma.actionProposal.findFirst.mock.calls[0][0].where).toMatchObject({ status: 'PENDING', hash: proposalHash('enrich_company', { companyId: COMPANY }) });
  });

  it('dos sugerencias iguales en el mismo run dan una sola propuesta', async () => {
    const { d, prisma } = deps();
    prisma.actionProposal.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'p1' });
    const out = await createAgentProposals(d, RUN, [sug('enrich_company', { companyId: COMPANY }), sug('enrich_company', { companyId: COMPANY })]);
    expect(out.map((o) => o.proposalId)).toEqual(['p1', 'p1']);
    expect(prisma.actionProposal.create).toHaveBeenCalledTimes(1);
  });

  it('si preparar falla (la empresa ya no existe), esa sugerencia queda sin propuesta y las demás siguen', async () => {
    const { d, prisma } = deps();
    prisma.company.findUnique.mockResolvedValueOnce(null);
    const out = await createAgentProposals(d, RUN, [sug('enrich_company', { companyId: COMPANY }), sug('trigger_search', { searchDefinitionId: DEF })]);
    expect(out).toEqual([{ index: 1, proposalId: 'p1', created: true }]);
  });
});

describe('ProposalsService.confirm · parada de emergencia (AC14)', () => {
  const FACT = '00000000-0000-4000-8000-000000000001';
  function build(tool: string, params: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    const row = { id: 'p1', status: 'PENDING', tool, params, hash: proposalHash(tool, params), expiresAt: new Date(Date.now() + 1e6), result: null, summary: 's', sessionId: null, ...extra };
    const prisma = {
      actionProposal: {
        findUnique: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...row, ...data })),
      },
    };
    const settings = { assertEffectsAllowed: vi.fn().mockRejectedValue(new ForbiddenException({ reason: 'kill_switch' })) };
    const profile = { deleteFact: vi.fn().mockResolvedValue(undefined), reviewFact: vi.fn() };
    const targets = { create: vi.fn().mockResolvedValue({}) };
    const svc = new ProposalsService(prisma as never, { record: vi.fn() } as never, profile as never, {} as never, {} as never, settings as never, targets as never, {} as never, {} as never, {} as never);
    return { svc, prisma, settings, profile, targets };
  }

  it.each([
    ['create_company_target', { companyId: FACT }],
    ['enrich_company', { companyId: FACT }],
    ['trigger_search', { searchDefinitionId: FACT }],
    ['run_osm_search', { categories: ['bares'], zone: 'Madrid', relationship: 'CLIENT', limit: 5 }],
  ])('%s con la parada activa: 403 kill_switch, sigue PENDING y no se ejecuta', async (tool, params) => {
    const { svc, prisma, settings, targets } = build(tool, params);
    await expect(svc.confirm('p1', 'web')).rejects.toBeInstanceOf(ForbiddenException);
    expect(settings.assertEffectsAllowed).toHaveBeenCalledWith('assistant.proposal.confirm', { type: 'PERSON', id: 'web' });
    expect(prisma.actionProposal.updateMany).not.toHaveBeenCalled();
    expect(targets.create).not.toHaveBeenCalled();
  });

  it.each([
    ['delete_fact', { factId: FACT }],
    ['review_fact', { factId: FACT, decision: 'CONFIRM' }],
  ])('%s (acción interna de la persona) se confirma aunque la parada esté activa', async (tool, params) => {
    const { svc, settings, profile } = build(tool, params);
    await svc.confirm('p1', 'web');
    expect(settings.assertEffectsAllowed).not.toHaveBeenCalled();
    expect(profile.deleteFact.mock.calls.length + profile.reviewFact.mock.calls.length).toBe(1);
  });
});

describe('acciones sugeridas por el agente · origen de lo que lanzan (AC11/AC14)', () => {
  const ctx = (fromAgentRun: boolean) => ({
    fromAgentRun,
    definitions: { triggerRuns: vi.fn().mockResolvedValue([]) },
    companySearches: { launch: vi.fn().mockResolvedValue({}) },
  });
  const osm = { categories: ['bares'], zone: 'Madrid', relationship: 'CLIENT', limit: 5 };

  it('al confirmar una propuesta del agente, las búsquedas se lanzan con trigger AGENT (cuentan para searchesPerDay)', async () => {
    const c = ctx(true);
    await PROPOSAL_ACTIONS.trigger_search.execute({ searchDefinitionId: DEF }, c as never, {});
    await PROPOSAL_ACTIONS.run_osm_search.execute(osm as never, c as never, {});
    expect(c.definitions.triggerRuns).toHaveBeenCalledWith(DEF, 'web', 'AGENT');
    expect(c.companySearches.launch).toHaveBeenCalledWith(osm, 'web', 'AGENT');
  });

  it('una propuesta del chat sigue lanzándose como MANUAL', async () => {
    const c = ctx(false);
    await PROPOSAL_ACTIONS.trigger_search.execute({ searchDefinitionId: DEF }, c as never, {});
    await PROPOSAL_ACTIONS.run_osm_search.execute(osm as never, c as never, {});
    expect(c.definitions.triggerRuns).toHaveBeenCalledWith(DEF, 'web', 'MANUAL');
    expect(c.companySearches.launch).toHaveBeenCalledWith(osm, 'web', 'MANUAL');
  });
});
