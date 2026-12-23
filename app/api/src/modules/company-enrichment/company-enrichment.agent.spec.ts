import { Logger } from '@nestjs/common';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CompanyEnrichmentService } from './company-enrichment.service.js';

// S2: process() en modo AGENT con ClaudeRunner simulado (sin lanzar Claude).
const SRC = 'https://acme.es/contacto';

beforeAll(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

function agentJson(extra: Record<string, unknown> = {}) {
  return (
    'Investigado.\n```json\n' +
    JSON.stringify({
      summary: 'Consultora de software',
      fields: {
        phone: { value: '+34 911 222 333', sourceUrl: SRC, excerpt: 'Tel. +34 911 222 333', type: 'FACT' },
        city: { value: 'Madrid', sourceUrl: 'https://inventada.com/x', excerpt: 'Madrid', type: 'FACT' },
      },
      technologies: [{ name: 'React', sourceUrl: SRC }],
      contacts: [
        { type: 'EMAIL', value: 'info@acme.es', sourceUrl: SRC },
        { type: 'PHONE', value: '+34 911 222 333', sourceUrl: SRC },
        { type: 'EMAIL', value: 'old@acme.es', sourceUrl: SRC },
      ],
      hiringSignals: [{ url: SRC, excerpt: 'Trabaja con nosotros' }],
      research: { need: 'Web anticuada', needKind: 'DEMONSTRATED', scoreBreakdown: { services: 10, need: 10, economic: 5, contact: 5, external: 0, location: 5 } },
      evidence: [{ url: SRC, excerpt: 'Web de 2012', type: 'INFERENCE' }],
      ...extra,
    }) +
    '\n```'
  );
}

function setup(run: { text: string; error?: string; fetchedUrls?: string[]; searchUrls?: string[] }, opts: { enabled?: boolean; pausedAfterRun?: boolean; skill?: boolean } = {}) {
  const company = {
    id: 'c1',
    name: 'Acme',
    website: null,
    domain: null,
    phone: null,
    city: null,
    description: null,
    industry: null,
    size: null,
    address: null,
    linkedinUrl: null,
    country: 'ES',
    type: null,
    technologies: ['Vue'],
    contacts: [{ id: 'k1', type: 'EMAIL', value: 'OLD@acme.es', role: null, sourceUrl: null }],
  };
  const target = { id: 't1', companyId: 'c1', status: 'NEW', fitScore: null, relationship: 'CLIENT' };
  const prisma: Record<string, Record<string, ReturnType<typeof vi.fn>>> & { $transaction?: unknown } = {
    companyEnrichment: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'e1', taskId: 'task1', companyId: 'c1', mode: 'AGENT', company }),
      update: vi.fn().mockResolvedValue({}),
    },
    company: { findUniqueOrThrow: vi.fn().mockResolvedValue(company), update: vi.fn().mockResolvedValue({}) },
    companyTarget: {
      findMany: vi.fn().mockResolvedValue([target]),
      update: vi.fn().mockResolvedValue({}),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ ...target, needKind: 'INFERRED', certainty: 'INSUFFICIENT_INFO' }),
    },
    auditEvent: { findMany: vi.fn().mockResolvedValue([]) },
    evidence: { findMany: vi.fn().mockResolvedValue([]), createMany: vi.fn().mockResolvedValue({}) },
    contactChannel: {
      findMany: vi.fn().mockResolvedValue(company.contacts),
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: `cc-${data.value}`, ...data })),
    },
    companyHiringSignal: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'hs1', ...data })),
    },
  };
  prisma.$transaction = vi.fn((fn: (tx: unknown) => unknown) => fn(prisma));
  const audit = { record: vi.fn() };
  const tasks = { markStatus: vi.fn() };
  const assessments = { create: vi.fn().mockResolvedValue({ score: 40 }) };
  let calls = 0;
  const settings = {
    pausedByKillSwitch: vi.fn().mockImplementation(() => Promise.resolve(opts.pausedAfterRun ? calls++ > 0 : false)),
    assertEffectsAllowed: vi.fn(),
  };
  const claude = {
    enabled: opts.enabled ?? true,
    skillInstalled: vi.fn().mockReturnValue(opts.skill ?? true),
    run: vi.fn().mockResolvedValue({ fetchedUrls: [SRC], searchUrls: [], usage: { inputTokens: 100, outputTokens: 20 }, ...run }),
  };
  const service = new CompanyEnrichmentService(prisma as never, audit as never, tasks as never, assessments as never, settings as never, claude as never);
  return { service, prisma, audit, tasks, claude };
}

const finalUpdate = (prisma: ReturnType<typeof setup>['prisma']) => prisma.companyEnrichment.update.mock.calls.at(-1)![0].data;

describe('CompanyEnrichmentService.process · modo AGENT', () => {
  it('salida válida: aplica patch, contactos, señales, research y audita con before/after', async () => {
    const { service, prisma, audit, claude, tasks } = setup({ text: agentJson() });
    expect(await service.process('e1')).toBe(true);

    const runInput = claude.run.mock.calls[0][0];
    expect(runInput.tooling).toEqual({ tools: [], web: true, skills: ['investigar-empresa'] });
    expect(runInput.replaceSystemPrompt).toBe(true);
    expect(runInput.prompt).toMatch(/No hay web registrada/);

    // Patch: phone sí (visitada), city no (URL no visitada); tecnologías unidas.
    expect(prisma.company.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { phone: '+34 911 222 333', technologies: ['Vue', 'React'] } });
    // Contactos: EMAIL nuevo y teléfono como OTHER 'Teléfono'; old@ ya existía.
    const created = prisma.contactChannel.create.mock.calls.map((c) => c[0].data);
    expect(created).toEqual([
      { companyId: 'c1', type: 'EMAIL', value: 'info@acme.es', sourceUrl: SRC },
      { companyId: 'c1', type: 'OTHER', value: '+34 911 222 333', role: 'Teléfono', sourceUrl: SRC },
    ]);
    expect(prisma.companyHiringSignal.create.mock.calls[0][0].data).toMatchObject({ type: 'VACANCY_WEB', url: SRC });
    // Research en el target; DEMONSTRATED sin FACT -> INFERRED.
    const targetData = prisma.companyTarget.update.mock.calls.find((c) => c[0].data.need)![0].data;
    expect(targetData).toMatchObject({ need: 'Web anticuada', needKind: 'INFERRED' });
    // R1: fitScore del desglose normalizado (contactos sin fuente -> contact 0; sin zona -> location ≤ 5).
    const scored = prisma.companyTarget.update.mock.calls.find((c) => c[0].data.scoreBreakdown)![0].data;
    expect(scored.scoreBreakdown).toEqual({ services: 10, need: 10, economic: 5, contact: 0, external: 0, location: 5 });
    expect(scored.fitScore).toBe(30);
    expect(scored.scoreRationale.contact).toMatchObject({ modelValue: 5, serverReason: expect.stringMatching(/sin contactos con fuente/) });
    const ev = prisma.evidence.createMany.mock.calls.flatMap((c) => c[0].data);
    expect(ev).toContainEqual(expect.objectContaining({ entityType: 'CompanyTarget', entityId: 't1', url: SRC, type: 'INFERENCE' }));

    const enriched = audit.record.mock.calls.map((c) => c[0]).find((a) => a.action === 'company.enriched');
    expect(enriched).toMatchObject({ actorType: 'AGENT', actorId: 'company-enrichment-agent', before: { phone: null, technologies: ['Vue'] } });
    expect(enriched.after.changes[0]).toMatchObject({ field: 'phone', before: null, after: '+34 911 222 333', sourceUrl: SRC });
    // NEW -> RESEARCHED.
    expect(prisma.companyTarget.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { status: 'RESEARCHED' } });

    const data = finalUpdate(prisma);
    expect(data.status).toBe('COMPLETED');
    expect(data.tokensUsed).toBe(120);
    expect(data.result).toMatchObject({
      mode: 'AGENT',
      pagesVisited: [SRC],
      searchResults: [],
      blockedByRobots: [],
      fieldsUpdated: ['phone', 'technologies'],
      summary: 'Consultora de software',
      targetsResearched: ['t1'],
    });
    expect(data.result.discarded).toContainEqual(expect.objectContaining({ kind: 'field', key: 'city' }));
    expect(tasks.markStatus).toHaveBeenLastCalledWith('task1', 'COMPLETED', { progress: 100 });
  });

  it('R1: no duplica evidencia ya guardada y deriva la certeza (auditada como SYSTEM)', async () => {
    const json = agentJson({
      evidence: [
        { url: SRC, excerpt: 'Web de 2012', type: 'FACT' },
        { url: SRC, excerpt: 'Equipo de 20 personas', type: 'FACT' },
      ],
    });
    const { service, prisma, audit } = setup({ text: json });
    prisma.evidence.findMany.mockResolvedValue([
      { id: 'e0', url: `${SRC}/`, excerpt: 'Web de 2012 ', type: 'FACT' },
      { id: 'e9', url: SRC, excerpt: 'Equipo de 20 personas', type: 'FACT' },
    ]);
    prisma.companyHiringSignal.findFirst.mockResolvedValueOnce(null).mockResolvedValue({ id: 'hs1' });
    await service.process('e1');
    const ev = prisma.evidence.createMany.mock.calls.flatMap((c) => c[0].data);
    expect(ev.map((e) => e.excerpt)).not.toContain('Web de 2012');
    expect(prisma.companyTarget.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { certainty: 'COMPANY_WITH_SIGNALS' } });
    const derived = audit.record.mock.calls.map((c) => c[0]).find((a) => a.action === 'company_target.certainty_derived');
    expect(derived).toMatchObject({ actorType: 'SYSTEM', entityId: 't1', before: { certainty: 'INSUFFICIENT_INFO' }, after: { certainty: 'COMPANY_WITH_SIGNALS' } });
  });

  it('salida inválida -> FAILED sin escribir datos', async () => {
    const { service, prisma } = setup({ text: 'sin json' });
    await service.process('e1');
    expect(finalUpdate(prisma)).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/salida del agente inválida/) });
    expect(prisma.company.update).not.toHaveBeenCalled();
  });

  it('timeout del runner -> FAILED con error claro', async () => {
    const { service, prisma } = setup({ text: '', error: 'timeout' });
    await service.process('e1');
    expect(finalUpdate(prisma)).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/timeout/) });
  });

  it('runner deshabilitado -> FAILED sin llamar a Claude', async () => {
    const { service, prisma, claude } = setup({ text: agentJson() }, { enabled: false });
    await service.process('e1');
    expect(claude.run).not.toHaveBeenCalled();
    expect(finalUpdate(prisma)).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/deshabilitad/) });
  });

  it('I-C: skill investigar-empresa no instalada -> FAILED sin llamar a Claude', async () => {
    const { service, prisma, claude } = setup({ text: agentJson() }, { skill: false });
    await service.process('e1');
    expect(claude.run).not.toHaveBeenCalled();
    expect(finalUpdate(prisma)).toMatchObject({ status: 'FAILED', error: 'skill investigar-empresa no instalada' });
  });

  it('parada de emergencia activada durante la ejecución -> FAILED sin aplicar', async () => {
    const { service, prisma } = setup({ text: agentJson() }, { pausedAfterRun: true });
    await service.process('e1');
    expect(prisma.company.update).not.toHaveBeenCalled();
    expect(finalUpdate(prisma)).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/parada/) });
  });
});
