import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { OfferResearchService, RESEARCH_REUSE_DAYS } from './offer-research.service.js';
import { OfferResearchWorkerService } from './offer-research-worker.service.js';
import { RobotsBlockedError, createWebScraper } from '../sources/connectors/companies/web-scraper.js';
import { htmlToLines, extractOfferSections, extractCompanyInfo } from './offer-extract.js';

const DAY = 86_400_000;
const OFFER_HTML = `<html><body><nav>Inicio</nav><h1>Backend Developer</h1>
<h2>Responsabilidades</h2><ul><li>Diseñar APIs REST con NestJS</li><li>Mantener la base de datos PostgreSQL</li></ul>
<h2>Requisitos</h2><ul><li>3 años con TypeScript</li><li>Experiencia con Docker</li></ul>
<h2>Se valorará</h2><ul><li>Conocimientos de Kubernetes</li></ul>
<h2>Qué ofrecemos</h2><ul><li>Remoto total</li></ul></body></html>`;
const COMPANY_HTML = `<html><head><meta name="description" content="Acme construye software de logística para pymes de toda Europa."></head>
<body><p>Somos más de 120 empleados.</p><h2>Nuestros valores</h2><ul><li>Transparencia</li><li>Aprendizaje continuo</li></ul></body></html>`;

function opp(over: Record<string, unknown> = {}) {
  return {
    id: 'op1',
    title: 'Backend Developer',
    description: 'Descripción guardada de la oferta con requisitos.',
    requirements: null,
    originalUrl: 'https://acme.example/jobs/1',
    company: { id: 'c1', name: 'Acme', website: 'https://acme.example/', domain: null, industry: null, size: null, description: null },
    ...over,
  };
}

function setup(opts: { paused?: boolean; opportunity?: unknown; completed?: unknown; pending?: unknown } = {}) {
  const prisma = {
    jobOpportunity: { findUnique: vi.fn().mockResolvedValue('opportunity' in opts ? opts.opportunity : opp()) },
    opportunityResearch: {
      findFirst: vi.fn().mockImplementation(async ({ where }) => {
        if (where.status === 'COMPLETED') return opts.completed ?? null;
        if (where.status?.in) return opts.pending ?? null;
        return opts.completed ?? opts.pending ?? null;
      }),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockImplementation(async ({ data }) => ({ id: 'r-new', status: 'QUEUED', ...data })),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'r1', taskId: 't1', opportunityId: 'op1', opportunity: opp() }),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const settings = { pausedByKillSwitch: vi.fn().mockResolvedValue(opts.paused ?? false), assertEffectsAllowed: vi.fn() };
  const tasks = { markStatus: vi.fn(), create: vi.fn().mockResolvedValue({ id: 't-new' }) };
  const audit = { record: vi.fn() };
  const service = new OfferResearchService(prisma as never, audit as never, tasks as never, settings as never);
  vi.spyOn(service, 'failStale').mockResolvedValue(0);
  const reader = { readPage: vi.fn(), scrape: vi.fn() };
  (service as unknown as { reader: unknown }).reader = reader;
  return { service, prisma, settings, tasks, audit, reader };
}

const lastUpdate = (prisma: ReturnType<typeof setup>['prisma']) => prisma.opportunityResearch.update.mock.calls.at(-1)![0].data;

describe('OfferResearchService.enqueue', () => {
  it('reutiliza la COMPLETED de menos de 30 días sin encolar', async () => {
    const done = { id: 'r-old', status: 'COMPLETED', finishedAt: new Date(Date.now() - 5 * DAY) };
    const { service, prisma, tasks } = setup({ completed: done });
    const res = await service.enqueue('op1', 'web');
    expect(res).toMatchObject({ id: 'r-old', reused: true });
    expect(tasks.create).not.toHaveBeenCalled();
    expect(prisma.opportunityResearch.create).not.toHaveBeenCalled();
    const where = prisma.opportunityResearch.findFirst.mock.calls[0][0].where;
    expect(where.finishedAt.gte.getTime()).toBeLessThanOrEqual(Date.now() - RESEARCH_REUSE_DAYS * DAY + 1000);
  });

  it('devuelve la QUEUED/RUNNING en curso en vez de duplicar', async () => {
    const { service, tasks } = setup({ pending: { id: 'r-run', status: 'RUNNING' } });
    expect(await service.enqueue('op1', 'web')).toMatchObject({ id: 'r-run', reused: false });
    expect(tasks.create).not.toHaveBeenCalled();
  });

  it('sin nada reciente encola tarea e investigación y audita', async () => {
    const { service, tasks, prisma, audit } = setup();
    const res = await service.enqueue('op1', 'web');
    expect(tasks.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'offer_research', maxAttempts: 1 }));
    expect(prisma.opportunityResearch.create).toHaveBeenCalledWith({ data: { opportunityId: 'op1', taskId: 't-new' } });
    expect(res).toMatchObject({ id: 'r-new', reused: false });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'opportunity.research_requested', entityId: 'op1' }));
  });

  it('404 si la oferta no existe', async () => {
    const { service } = setup({ opportunity: null });
    await expect(service.enqueue('nope', 'web')).rejects.toThrow(/not found/);
  });

  it('el plugin con la parada activa no encola (assertEffectsAllowed)', async () => {
    const { service, settings } = setup();
    settings.assertEffectsAllowed.mockRejectedValue(new Error('paused'));
    await expect(service.enqueue('op1', 'plugin')).rejects.toThrow('paused');
  });
});

describe('OfferResearchService.process', () => {
  it('lee oferta y empresa y guarda resumen + fuentes con fecha y extracto ≤500', async () => {
    const { service, prisma, reader } = setup();
    reader.readPage.mockImplementation(async (u: string) => ({ url: u, html: u.includes('jobs') ? OFFER_HTML : COMPANY_HTML }));
    expect(await service.process('r1')).toBe(true);
    const data = lastUpdate(prisma);
    expect(data.status).toBe('COMPLETED');
    const r = data.result;
    expect(r.summary.role).toBe('Backend Developer');
    expect(r.summary.requirements).toEqual(['3 años con TypeScript', 'Experiencia con Docker']);
    expect(r.summary.responsibilities).toContain('Diseñar APIs REST con NestJS');
    expect(r.summary.niceToHave).toEqual(['Conocimientos de Kubernetes']);
    expect(r.summary.company.what).toMatch(/logística/);
    expect(r.summary.company.values).toEqual(['Transparencia', 'Aprendizaje continuo']);
    expect(r.sources).toHaveLength(2);
    for (const s of r.sources) {
      expect(s.excerpt.length).toBeLessThanOrEqual(500);
      expect(new Date(s.fetchedAt).getTime()).not.toBeNaN();
    }
    expect(r.warnings).toEqual([]);
  });

  it('una fuente caída deja un aviso y la tarea sigue', async () => {
    const { service, prisma, reader, tasks } = setup();
    reader.readPage.mockImplementation(async (u: string) => {
      if (u.includes('jobs')) throw new Error('respondió 503');
      return { url: u, html: COMPANY_HTML };
    });
    await service.process('r1');
    const data = lastUpdate(prisma);
    expect(data.status).toBe('COMPLETED');
    expect(data.result.warnings.join(' ')).toMatch(/503/);
    expect(data.result.sources.map((s: { url: string }) => s.url)).toContain('https://acme.example/');
    expect(tasks.markStatus).toHaveBeenLastCalledWith('t1', 'COMPLETED', expect.anything());
  });

  it('rechaza LinkedIn (oferta y empresa): no se lee y se avisa; usa la descripción guardada', async () => {
    const { service, prisma, reader } = setup();
    prisma.opportunityResearch.findUniqueOrThrow.mockResolvedValue({
      id: 'r1', taskId: 't1', opportunityId: 'op1',
      opportunity: opp({
        originalUrl: 'https://es.linkedin.com/jobs/view/123',
        company: { ...opp().company, website: 'https://www.linkedin.com/company/acme' },
      }),
    });
    await service.process('r1');
    expect(reader.readPage).not.toHaveBeenCalled();
    const data = lastUpdate(prisma);
    expect(data.status).toBe('COMPLETED');
    expect(data.result.warnings.filter((w: string) => /LinkedIn/.test(w))).toHaveLength(2);
  });

  it('manual:<hash> no se lee: usa la descripción guardada', async () => {
    const { service, prisma, reader } = setup();
    prisma.opportunityResearch.findUniqueOrThrow.mockResolvedValue({
      id: 'r1', taskId: 't1', opportunityId: 'op1',
      opportunity: opp({
        originalUrl: 'manual:abc123',
        description: 'Responsabilidades\n- Construir APIs\nRequisitos\n- TypeScript avanzado',
        company: { ...opp().company, website: null },
      }),
    });
    await service.process('r1');
    expect(reader.readPage).not.toHaveBeenCalled();
    const data = lastUpdate(prisma);
    expect(data.status).toBe('COMPLETED');
    expect(data.result.summary.requirements).toEqual(['TypeScript avanzado']);
    expect(data.result.summary.responsibilities).toEqual(['Construir APIs']);
  });

  it('robots.txt que robots prohíbe: la fuente se omite con aviso', async () => {
    const { service, prisma, reader } = setup();
    reader.readPage.mockImplementation(async (u: string) => {
      if (u.includes('jobs')) throw new RobotsBlockedError(u);
      return { url: u, html: COMPANY_HTML };
    });
    await service.process('r1');
    const data = lastUpdate(prisma);
    expect(data.result.warnings.join(' ')).toMatch(/robots/);
    expect(data.result.sources).toHaveLength(2); // empresa + descripción guardada
  });

  it('con el scraper real, un robots.txt que prohíbe impide pedir la página', async () => {
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      requested.push(url);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /', { status: 200 });
      return new Response(OFFER_HTML, { status: 200, headers: { 'content-type': 'text/html' } });
    });
    const real = createWebScraper({
      fetchImpl: fetchImpl as never,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      sleep: async () => {},
    });
    const { service, prisma } = setup();
    (service as unknown as { reader: unknown }).reader = real;
    await service.process('r1');
    expect(requested.filter((u) => !u.endsWith('/robots.txt'))).toEqual([]);
    const data = lastUpdate(prisma);
    expect(data.result.warnings.join(' ')).toMatch(/robots/);
  });

  it('todas las fuentes fallan y no hay descripción guardada: FAILED con error claro', async () => {
    const { service, prisma, reader, tasks } = setup();
    prisma.opportunityResearch.findUniqueOrThrow.mockResolvedValue({
      id: 'r1', taskId: 't1', opportunityId: 'op1', opportunity: opp({ description: null, requirements: null }),
    });
    reader.readPage.mockRejectedValue(new Error('caída'));
    await service.process('r1');
    const data = lastUpdate(prisma);
    expect(data.status).toBe('FAILED');
    expect(data.error).toMatch(/ninguna fuente/);
    expect(tasks.markStatus).toHaveBeenLastCalledWith('t1', 'FAILED', { error: data.error });
  });
});

describe('OfferResearchService · parada de emergencia (AC14)', () => {
  it('con la parada: processPending no consulta, ni reclama ni marca; process tampoco', async () => {
    const { service, prisma, tasks, settings } = setup({ paused: true });
    expect(await service.processPending()).toBe(0);
    expect(await service.process('r1')).toBe(false);
    expect(settings.pausedByKillSwitch).toHaveBeenCalledWith('offer-research-worker');
    expect(prisma.opportunityResearch.updateMany).not.toHaveBeenCalled();
    expect(tasks.markStatus).not.toHaveBeenCalled();
  });

  it('sin parada reclama y procesa (control)', async () => {
    const { service, prisma, reader } = setup();
    prisma.opportunityResearch.findMany.mockResolvedValue([{ id: 'r1' }]);
    reader.readPage.mockRejectedValue(new Error('x'));
    expect(await service.processPending()).toBe(1);
    expect(prisma.opportunityResearch.updateMany).toHaveBeenCalled();
  });

  it('el tick del worker delega en processPending', async () => {
    const research = { processPending: vi.fn().mockResolvedValue(0), failStale: vi.fn() };
    await new OfferResearchWorkerService(research as never).tick();
    expect(research.processPending).toHaveBeenCalled();
  });
});

describe('extracción determinista', () => {
  it('htmlToLines descarta nav/script y conserva las viñetas', () => {
    const lines = htmlToLines('<nav>Menú</nav><script>x()</script><h2>Requisitos</h2><ul><li>A</li><li>B</li></ul>');
    expect(lines).toEqual(['Requisitos', '- A', '- B']);
  });
  it('secciones en inglés', () => {
    const s = extractOfferSections(['Responsibilities:', '- Build things', 'Requirements:', '- 5 years Go', 'Nice to have', '- Rust', 'Benefits', '- Pizza']);
    expect(s).toEqual({ responsibilities: ['Build things'], requirements: ['5 years Go'], niceToHave: ['Rust'] });
  });
  it('empresa: tamaño y sector desde la ficha si la web no lo dice', () => {
    const c = extractCompanyInfo(undefined, { description: 'Software contable', industry: 'Finanzas', size: '51-200' });
    expect(c).toMatchObject({ what: 'Software contable', sector: 'Finanzas', size: '51-200', values: [] });
    expect(extractCompanyInfo(COMPANY_HTML, {}).size).toBe('120 empleados');
  });
});

describe('aislamiento (DEC-106)', () => {
  it('ningún archivo del módulo importa Profile, CV ni resume-generation', () => {
    const dir = __dirname;
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const imports = [...readFileSync(join(dir, f), 'utf8').matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
      for (const i of imports) expect(i, `${f} importa ${i}`).not.toMatch(/profile|resume|\bcv\b/i);
    }
  });

  // PrismaService es global: el aislamiento también exige no consultar tablas del Perfil ni del CV.
  it('ningún archivo del módulo usa prisma sobre modelos de Perfil o CV', () => {
    const models = [
      'candidateProfile', 'resumeDocument', 'resumeMaster', 'resumeBrief', 'professionalFact',
      'jobPreference', 'candidateSkill', 'assistantAttachment', 'applicationArtifact',
    ];
    const re = new RegExp(`\\b(?:prisma|tx|client)\\s*\\.\\s*(?:${models.join('|')})\\b`, 'i');
    const dir = __dirname;
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
    for (const f of files) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(re);
    expect('this.prisma.resumeDocument.findMany()').toMatch(re); // el detector funciona
  });

  it('el módulo Nest no importa ProfileModule', async () => {
    const { OfferResearchModule, OfferResearchWorkerModule } = await import('./offer-research.module.js');
    for (const m of [OfferResearchModule, OfferResearchWorkerModule]) {
      const imports = (Reflect.getMetadata('imports', m) ?? []) as { name: string }[];
      expect(imports.map((i) => i.name).join(',')).not.toMatch(/Profile|Resume/);
    }
  });
});
