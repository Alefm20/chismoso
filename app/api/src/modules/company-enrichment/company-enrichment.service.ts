import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { TasksService } from '../../core/tasks/tasks.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { EnrichmentMode, Prisma } from '../../generated/prisma/client.js';
import { ClaudeRunner } from '../agent-runs/claude-runner.js';
import { CERTAINTY_ACTOR, applyResearch, deriveCertainty, rescoreTarget, researchData, type CertaintyChange } from '../company-targets/company-targets.service.js';
import { buildEnrichmentSystemPrompt, buildEnrichmentUserPrompt, parseEnrichmentOutput } from './agent-enrichment.prompt.js';
import {
  dedupeAgentContacts,
  filterByVisitedUrls,
  planAgentCompanyPatch,
  toContactChannel,
  type AgentChange,
  type ContactChannelData,
  type Discarded,
} from './agent-enrichment.apply.js';
import type { AtsBoard } from '../sources/connectors/ats.js';
import {
  createWebScraper,
  planCompanyPatch,
  type ScrapeResult,
  type WebScraper,
} from '../sources/connectors/companies/web-scraper.js';

export const ENRICH_TASK_TYPE = 'company_enrichment';
export const ENRICH_BULK_MAX = 20;
// Un enriquecimiento QUEUED/RUNNING con más antigüedad que esto se considera
// colgado (worker caído a mitad, proceso reiniciado…) y se marca FAILED.
// Configurable con ENRICHMENT_STALE_MINUTES. Se mide desde createdAt (el
// modelo no tiene startedAt); un scrape real tarda segundos (5 páginas).
export const ENRICH_STALE_MINUTES_DEFAULT = 15;

function staleMinutes() {
  const v = Number(process.env.ENRICHMENT_STALE_MINUTES);
  return Number.isFinite(v) && v > 0 ? v : ENRICH_STALE_MINUTES_DEFAULT;
}

// Modo AGENT: una ejecución puede tardar hasta AGENT_TIMEOUT_MS (600 s); el
// umbral es ese timeout más un margen de 5 minutos, medido desde startedAt.
function agentStaleMinutes() {
  const t = Number(process.env.AGENT_TIMEOUT_MS);
  return Math.ceil((Number.isFinite(t) && t > 0 ? t : 600_000) / 60_000) + 5;
}

const AGENT_ACTOR = { actorType: 'AGENT' as const, actorId: 'company-enrichment-agent' };
const SCRAPER_ACTOR = { actorType: 'SYSTEM' as const, actorId: 'web-scraper' };
type Actor = typeof AGENT_ACTOR | typeof SCRAPER_ACTOR;

export interface EnrichmentResult {
  website: string;
  pagesVisited: string[];
  blockedByRobots: string[];
  errors: string[];
  fieldsUpdated: string[];
  contactsAdded: { type: 'EMAIL' | 'FORM' | 'OTHER'; value: string; sourceUrl: string }[];
  hiringSignalsAdded: { url: string }[];
  technologiesFound: string[];
  targetsResearched: string[];
}

// Resultado del modo AGENT: compatible con el del scraper y con lo propio del agente.
export interface AgentEnrichmentResult extends EnrichmentResult {
  mode: 'AGENT';
  /** Resultados de WebSearch no leídos (lo respaldado solo por ellos entra como INFERENCE). */
  searchResults: string[];
  changes: AgentChange[];
  discarded: Discarded[];
  summary: string;
  blocked: { url: string; reason: string }[];
}

function actorFor(client: ClientName) {
  return client === 'plugin' ? ('AGENT' as const) : ('PERSON' as const);
}

function websiteOf(company: { website: string | null; domain: string | null }) {
  if (company.website) return company.website;
  if (company.domain) return `https://${company.domain}/`;
  return null;
}

// DEC-042 / RULE-008 / CON-009: la persona (o el asistente vía API) lanza el
// enriquecimiento; se encola como BackgroundTask + CompanyEnrichment y lo
// procesa el worker (EnrichmentWorkerService), igual que los DiscoveryRun.
@Injectable()
export class CompanyEnrichmentService {
  private readonly logger = new Logger(CompanyEnrichmentService.name);
  // Una sola instancia: el rate limit por dominio y la caché de robots.txt
  // se comparten entre enriquecimientos del mismo proceso.
  private scraper: WebScraper | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tasks: TasksService,
    private readonly assessments: AssessmentsService,
    // AC14: parada de emergencia.
    private readonly settings: SystemSettingsService,
    // Solo en el worker (CompanyEnrichmentWorkerModule): el modo AGENT lanza `claude -p`.
    @Optional() private readonly claude?: ClaudeRunner,
  ) {}

  async enqueue(companyId: string, client: ClientName, mode: EnrichmentMode = 'SCRAPER') {
    if (client === 'plugin') await this.settings.assertEffectsAllowed('company_enrichment.enqueue', { type: 'AGENT', id: client });
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('company not found');
    // El agente busca la web si no la hay; el scraper la necesita.
    if (mode === 'SCRAPER' && !websiteOf(company)) throw new BadRequestException('la empresa no tiene web que investigar');

    // Si ya hay uno pendiente (y no colgado), de cualquier modo, se devuelve ese en vez de duplicar.
    await this.failStale();
    const pending = await this.prisma.companyEnrichment.findFirst({
      where: { companyId, status: { in: ['QUEUED', 'RUNNING'] } },
      orderBy: { createdAt: 'desc' },
    });
    if (pending) return pending;

    const task = await this.tasks.create({
      type: ENRICH_TASK_TYPE,
      idempotencyKey: `${ENRICH_TASK_TYPE}:${companyId}:${Date.now()}`,
      executor: 'SYSTEM',
      maxAttempts: 1,
    });
    const enrichment = await this.prisma.companyEnrichment.create({
      data: { companyId, taskId: task.id, mode },
    });
    await this.audit.record({
      actorType: actorFor(client),
      actorId: client,
      action: 'company.enrichment_requested',
      entityType: 'Company',
      entityId: companyId,
      after: { enrichmentId: enrichment.id, mode },
    });
    return enrichment;
  }

  async enqueueForTargets(targetIds: string[], client: ClientName) {
    if (client === 'plugin') await this.settings.assertEffectsAllowed('company_enrichment.enqueue', { type: 'AGENT', id: client });
    if (targetIds.length > ENRICH_BULK_MAX) {
      throw new BadRequestException(`máximo ${ENRICH_BULK_MAX} empresas por lote`);
    }
    const targets = await this.prisma.companyTarget.findMany({
      where: { id: { in: targetIds } },
      include: { company: true },
    });
    const companyIds = [...new Set(targets.map((t) => t.companyId))];
    const queued = [];
    const skipped: { companyId?: string; targetId?: string; reason: string }[] = [];
    const found = new Set(targets.map((t) => t.id));
    for (const targetId of new Set(targetIds)) {
      if (!found.has(targetId)) skipped.push({ targetId, reason: 'no existe' });
    }
    for (const companyId of companyIds) {
      const company = targets.find((t) => t.companyId === companyId)!.company;
      if (!websiteOf(company)) {
        skipped.push({ companyId, reason: 'sin web' });
        continue;
      }
      queued.push(await this.enqueue(companyId, client));
    }
    return { queued, skipped };
  }

  async get(id: string) {
    const enrichment = await this.prisma.companyEnrichment.findUnique({ where: { id } });
    if (!enrichment) throw new NotFoundException('enrichment not found');
    return enrichment;
  }

  async latestFor(companyId: string) {
    const enrichment = await this.prisma.companyEnrichment.findFirst({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
    });
    if (!enrichment) throw new NotFoundException('company has no enrichment');
    return enrichment;
  }

  // Marca FAILED los RUNNING cuyo BackgroundTask.startedAt supera el umbral de
  // su modo. Los QUEUED no caducan por antigüedad: esperan al worker. Se llama
  // al encolar y en cada ciclo.
  async failStale() {
    const running = await this.prisma.companyEnrichment.findMany({
      where: { status: 'RUNNING' },
      include: { task: { select: { startedAt: true } } },
    });
    let count = 0;
    for (const e of running) {
      const limit = e.mode === 'AGENT' ? agentStaleMinutes() : staleMinutes();
      const started = e.task.startedAt ?? e.createdAt;
      if (started.getTime() > Date.now() - limit * 60_000) continue;
      if (await this.failRunning(e, `stale: sin terminar tras ${limit} minutos en curso`)) count++;
    }
    return count;
  }

  // Al arrancar el worker, todo RUNNING es huérfano (el proceso que lo llevaba murió).
  async failOrphaned() {
    const running = await this.prisma.companyEnrichment.findMany({ where: { status: 'RUNNING' } });
    let count = 0;
    for (const e of running) {
      if (await this.failRunning(e, 'stale: huérfano, el worker se reinició con el enriquecimiento en curso')) count++;
    }
    return count;
  }

  private async failRunning(e: { id: string; taskId: string }, error: string) {
    // Condicionado al estado leído: si otro proceso lo cerró entretanto, no se toca.
    const updated = await this.prisma.companyEnrichment.updateMany({
      where: { id: e.id, status: 'RUNNING' },
      data: { status: 'FAILED', error, finishedAt: new Date() },
    });
    if (!updated.count) return false;
    await this.tasks.markStatus(e.taskId, 'FAILED', { error });
    this.logger.warn(`enriquecimiento ${e.id} marcado como colgado`);
    return true;
  }

  // Solo en el worker. Devuelve el número de enriquecimientos procesados.
  async processPending() {
    // AC14: con la parada no se cierra, reclama ni procesa nada; los QUEUED siguen QUEUED.
    if (await this.settings.pausedByKillSwitch('enrichment-worker')) return 0;
    await this.failStale();
    const pending = await this.prisma.companyEnrichment.findMany({
      where: { status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
      take: ENRICH_BULK_MAX,
    });
    let processed = 0;
    for (const e of pending) {
      // Fresco antes de cada empresa (cada una abre una web y escribe datos).
      if (await this.settings.pausedByKillSwitch('enrichment-worker')) break;
      if (await this.process(e.id)) processed++;
    }
    return processed;
  }

  // Reclamo atómico QUEUED -> RUNNING: si otro worker ya lo reclamó, no se
  // procesa (devuelve false).
  async process(id: string) {
    if (await this.settings.pausedByKillSwitch('enrichment-worker')) return false;
    const claimed = await this.prisma.companyEnrichment.updateMany({
      where: { id, status: 'QUEUED' },
      data: { status: 'RUNNING' },
    });
    if (!claimed.count) return false;
    const enrichment = await this.prisma.companyEnrichment.findUniqueOrThrow({
      where: { id },
      include: { company: true },
    });
    await this.tasks.markStatus(enrichment.taskId, 'RUNNING');
    try {
      let result: EnrichmentResult;
      let tokensUsed: number | undefined;
      if (enrichment.mode === 'AGENT') {
        ({ result, tokensUsed } = await this.runAgent(enrichment.companyId));
      } else {
        const website = websiteOf(enrichment.company);
        if (!website) throw new Error('la empresa no tiene web que investigar');
        const scrape = await this.getScraper().then((s) => s.scrape(website));
        result = await this.apply(enrichment.companyId, website, scrape);
      }
      await this.prisma.companyEnrichment.update({
        where: { id },
        data: {
          status: 'COMPLETED',
          result: result as unknown as Prisma.InputJsonValue,
          finishedAt: new Date(),
          ...(tokensUsed !== undefined ? { tokensUsed } : {}),
        },
      });
      await this.tasks.markStatus(enrichment.taskId, 'COMPLETED', { progress: 100 });
    } catch (err) {
      const message = (err as Error).message;
      this.logger.warn(`enriquecimiento ${id} falló: ${message}`);
      await this.prisma.companyEnrichment.update({
        where: { id },
        data: { status: 'FAILED', error: message, finishedAt: new Date() },
      });
      await this.tasks.markStatus(enrichment.taskId, 'FAILED', { error: message });
    }
    return true;
  }

  // Modo AGENT (RULE-016: lo del agente entra con su tipo FACT/INFERENCE y fuente).
  // Orden: parse -> filterByVisitedUrls -> planAgentCompanyPatch/dedupe -> persistir.
  private async runAgent(companyId: string): Promise<{ result: AgentEnrichmentResult; tokensUsed?: number }> {
    if (!this.claude || !this.claude.enabled) {
      throw new Error('ejecutor de IA deshabilitado (AGENT_AUTONOMY_ENABLED=false o sin ClaudeRunner en este proceso)');
    }
    if (!this.claude.skillInstalled('investigar-empresa')) throw new Error('skill investigar-empresa no instalada');
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, include: { contacts: true } });
    const targets = await this.prisma.companyTarget.findMany({ where: { companyId } });
    const evidence = targets.length
      ? await this.prisma.evidence.findMany({ where: { entityType: 'CompanyTarget', entityId: { in: targets.map((t) => t.id) } } })
      : [];
    const target = targets[0];
    const prompt = buildEnrichmentUserPrompt({
      company,
      target: target
        ? {
            relationship: target.relationship,
            status: target.status,
            reason: target.reason,
            need: target.need,
            needKind: target.needKind,
            offer: target.offer,
            fitRationale: target.fitRationale,
            scoreBreakdown: target.scoreBreakdown,
          }
        : null,
      contacts: company.contacts.map((c) => ({ id: c.id, type: c.type, value: c.value, role: c.role, sourceUrl: c.sourceUrl })),
      evidence: evidence.map((e) => ({ url: e.url, excerpt: e.excerpt, type: e.type })),
    });
    const num = (key: string, def: number) => {
      const n = Number(process.env[key]);
      return Number.isFinite(n) && n > 0 ? n : def;
    };
    const run = await this.claude.run({
      systemPrompt: buildEnrichmentSystemPrompt(),
      prompt,
      tooling: { tools: [], web: true, skills: ['investigar-empresa'] },
      replaceSystemPrompt: true,
      maxTurns: num('ENRICHMENT_AGENT_MAX_TURNS', 20),
      model: process.env.ENRICHMENT_AGENT_MODEL || undefined,
    });
    const tokensUsed = run.usage ? run.usage.inputTokens + run.usage.outputTokens : undefined;
    if (run.error) throw new Error(`agente de IA: ${run.error === 'timeout' ? 'timeout (AGENT_TIMEOUT_MS)' : run.error}`);
    const parsed = parseEnrichmentOutput(run.text);
    if (!parsed.ok) throw new Error(`salida del agente inválida: ${parsed.error}`);
    // La ejecución tarda minutos: la parada pudo activarse entretanto.
    if (await this.settings.pausedByKillSwitch('enrichment-worker')) {
      throw new Error('parada de emergencia activa: no se aplican los cambios del agente');
    }

    const filtered = filterByVisitedUrls(parsed.output, run.fetchedUrls, run.searchUrls);
    const output = filtered.output;
    const plan = planAgentCompanyPatch(company, output);
    const discarded = [...filtered.discarded, ...plan.discarded];
    const channels: ContactChannelData[] = [];
    for (const c of dedupeAgentContacts(company.contacts.map((k) => k.value), output.contacts ?? [])) {
      const ch = toContactChannel(c);
      if (ch) channels.push(ch);
      else discarded.push({ kind: 'contact', key: c.value, url: c.sourceUrl, reason: `valor no válido para ${c.type}` });
    }
    // Evidencia por target: la del agente y la de cada campo aplicado, con su tipo.
    const fieldEvidence = plan.changes.flatMap((ch) => {
      const f = ch.field === 'technologies' ? undefined : output.fields[ch.field];
      return f ? [{ url: f.sourceUrl, excerpt: (f.excerpt || f.value).slice(0, 1000), type: f.type }] : [];
    });
    const targetEvidence = [...(output.evidence ?? []), ...fieldEvidence].filter((e) => e.excerpt.trim());
    const research = output.research;
    const hasResearch = !!research || targetEvidence.length > 0;

    const written = await this.prisma.$transaction(async (tx) => {
      if (Object.keys(plan.patch).length) await tx.company.update({ where: { id: companyId }, data: plan.patch });
      const contacts = [];
      for (const ch of channels) contacts.push(await tx.contactChannel.create({ data: { companyId, ...ch } }));
      const signals = [];
      for (const h of output.hiringSignals ?? []) {
        if (await tx.companyHiringSignal.findFirst({ where: { companyId, url: h.url } })) continue;
        signals.push(
          await tx.companyHiringSignal.create({
            data: { companyId, type: 'VACANCY_WEB', url: h.url, date: new Date(), excerpt: h.excerpt, confidence: 'LOW' },
          }),
        );
      }
      const researched = [];
      if (hasResearch) {
        const r = { ...research, evidence: targetEvidence.length ? targetEvidence : undefined };
        for (const t of targets) {
          // Como CompanyTargetsService.research(): applyResearch normaliza el desglose y calcula fitScore.
          await tx.companyTarget.update({ where: { id: t.id }, data: researchData(r) });
          const added = await applyResearch(tx, t.id, companyId, r);
          const after = await tx.companyTarget.findUniqueOrThrow({ where: { id: t.id } });
          researched.push({ target: t, added, after });
        }
      }
      const certainties = await this.deriveCertainties(tx, companyId);
      return { contacts, signals, researched, certainties };
    });

    // Auditoría (append-only) con before/after por campo.
    if (plan.changes.length) {
      await this.audit.record({
        ...AGENT_ACTOR,
        action: 'company.enriched',
        entityType: 'Company',
        entityId: companyId,
        before: Object.fromEntries(plan.changes.map((c) => [c.field, c.before])),
        after: { ...plan.patch, changes: plan.changes } as unknown as Prisma.InputJsonValue,
      });
    }
    for (const c of written.contacts) {
      await this.audit.record({
        ...AGENT_ACTOR,
        action: 'contact_channel.created',
        entityType: 'ContactChannel',
        entityId: c.id,
        after: { type: c.type, companyId, sourceUrl: c.sourceUrl },
      });
    }
    for (const s of written.signals) {
      await this.audit.record({
        ...AGENT_ACTOR,
        action: 'hiring_signal.created',
        entityType: 'CompanyHiringSignal',
        entityId: s.id,
        after: { companyId, type: s.type, url: s.url },
      });
    }
    for (const { target: t, added, after } of written.researched) {
      await this.audit.record({
        ...AGENT_ACTOR,
        action: 'company_target.researched',
        entityType: 'CompanyTarget',
        entityId: t.id,
        before: { fitScore: t.fitScore, scoreBreakdown: t.scoreBreakdown, needKind: t.needKind, confidence: t.confidence },
        after: {
          ...researchData(research ?? {}),
          fitScore: after.fitScore,
          scoreBreakdown: after.scoreBreakdown,
          scoreRationale: after.scoreRationale,
          ...added,
        } as Prisma.InputJsonValue,
      });
    }

    const changed = plan.changes.length + written.contacts.length + written.signals.length + written.researched.length > 0;
    const targetsResearched = changed ? await this.markResearched(companyId, AGENT_ACTOR) : [];
    if (changed) await this.reassess(companyId, AGENT_ACTOR);
    await this.auditCertainties(written.certainties);

    return {
      tokensUsed,
      result: {
        mode: 'AGENT',
        website: plan.patch.website ?? output.websiteFound ?? websiteOf(company) ?? '',
        pagesVisited: run.fetchedUrls,
        searchResults: run.searchUrls,
        blockedByRobots: [],
        errors: [],
        fieldsUpdated: plan.changes.map((c) => c.field),
        contactsAdded: written.contacts.map((c) => ({ type: c.type as 'EMAIL' | 'FORM' | 'OTHER', value: c.value, sourceUrl: c.sourceUrl ?? '' })),
        hiringSignalsAdded: written.signals.map((s) => ({ url: s.url })),
        technologiesFound: (output.technologies ?? []).map((t) => t.name),
        targetsResearched,
        changes: plan.changes,
        discarded,
        summary: output.summary,
        blocked: output.blocked ?? [],
      },
    };
  }

  private async getScraper() {
    if (!this.scraper) {
      const catalog = await this.prisma.technology.findMany({ select: { name: true } });
      this.scraper = createWebScraper({ catalog: catalog.map((t) => t.name) });
    }
    return this.scraper;
  }

  private async apply(companyId: string, website: string, scrape: ScrapeResult): Promise<EnrichmentResult> {
    const before = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    await this.saveAtsBoards(companyId, before.atsBoards, scrape.atsBoards ?? []);
    const patch = planCompanyPatch(before, scrape);
    const fieldsUpdated = Object.keys(patch);
    if (fieldsUpdated.length) {
      await this.prisma.company.update({ where: { id: companyId }, data: patch });
      await this.audit.record({
        actorType: 'SYSTEM',
        actorId: 'web-scraper',
        action: 'company.enriched',
        entityType: 'Company',
        entityId: companyId,
        before: Object.fromEntries(fieldsUpdated.map((k) => [k, before[k as keyof typeof before] ?? null])),
        after: patch,
      });
    }

    // Contactos públicos, deduplicados contra los existentes (RULE-007).
    const existing = await this.prisma.contactChannel.findMany({ where: { companyId } });
    const known = new Set(existing.map((c) => c.value.toLowerCase()));
    const candidates = [
      ...scrape.emails.map((e) => ({ type: 'EMAIL' as const, ...e })),
      ...scrape.phones.map((p) => ({ type: 'OTHER' as const, ...p })),
    ];
    const contactsAdded: EnrichmentResult['contactsAdded'] = [];
    for (const c of candidates) {
      if (known.has(c.value.toLowerCase())) continue;
      known.add(c.value.toLowerCase());
      const contact = await this.prisma.contactChannel.create({
        data: {
          companyId,
          type: c.type,
          value: c.value,
          role: c.type === 'OTHER' ? 'Teléfono' : undefined,
          sourceUrl: c.sourceUrl,
        },
      });
      await this.audit.record({
        actorType: 'SYSTEM',
        actorId: 'web-scraper',
        action: 'contact_channel.created',
        entityType: 'ContactChannel',
        entityId: contact.id,
        after: { type: contact.type, companyId, sourceUrl: c.sourceUrl },
      });
      contactsAdded.push(c);
    }

    // Página de empleo -> señal VACANCY_WEB (una por URL).
    const hiringSignalsAdded: EnrichmentResult['hiringSignalsAdded'] = [];
    for (const page of scrape.careers) {
      const dup = await this.prisma.companyHiringSignal.findFirst({ where: { companyId, url: page.url } });
      if (dup) continue;
      const signal = await this.prisma.companyHiringSignal.create({
        data: {
          companyId,
          type: 'VACANCY_WEB',
          url: page.url,
          date: new Date(),
          excerpt: page.excerpt,
          confidence: 'LOW',
        },
      });
      await this.audit.record({
        actorType: 'SYSTEM',
        actorId: 'web-scraper',
        action: 'hiring_signal.created',
        entityType: 'CompanyHiringSignal',
        entityId: signal.id,
        after: { companyId, type: signal.type, url: signal.url },
      });
      hiringSignalsAdded.push({ url: page.url });
    }

    const changed = fieldsUpdated.length + contactsAdded.length + hiringSignalsAdded.length > 0;
    const targetsResearched = changed ? await this.markResearched(companyId, SCRAPER_ACTOR) : [];
    if (changed) {
      // R1: contactos nuevos -> renormalizar el desglose guardado y derivar la certeza, en una transacción.
      const certainties = await this.prisma.$transaction(async (tx) => {
        const targets = await tx.companyTarget.findMany({ where: { companyId }, select: { id: true } });
        for (const t of targets) await rescoreTarget(tx, t.id, companyId);
        return this.deriveCertainties(tx, companyId);
      });
      await this.reassess(companyId, SCRAPER_ACTOR);
      await this.auditCertainties(certainties);
    }

    return {
      website,
      pagesVisited: scrape.pagesVisited,
      blockedByRobots: scrape.blockedByRobots,
      errors: scrape.errors,
      fieldsUpdated,
      contactsAdded,
      hiringSignalsAdded,
      technologiesFound: scrape.technologies,
      targetsResearched,
    };
  }

  // Suma los tableros ATS detectados a los que ya tenía la empresa.
  private async saveAtsBoards(companyId: string, current: Prisma.JsonValue | null, found: AtsBoard[]) {
    if (found.length === 0) return;
    const known = Array.isArray(current) ? (current as unknown as AtsBoard[]) : [];
    const merged = [...known];
    for (const board of found) {
      if (!merged.some((b) => b.provider === board.provider && b.token.toLowerCase() === board.token.toLowerCase())) {
        merged.push(board);
      }
    }
    if (merged.length === known.length) return;
    await this.prisma.company.update({
      where: { id: companyId },
      data: { atsBoards: merged as unknown as Prisma.InputJsonValue },
    });
  }

  private async markResearched(companyId: string, actor: Actor) {
    const targets = await this.prisma.companyTarget.findMany({ where: { companyId, status: 'NEW' } });
    for (const t of targets) {
      await this.prisma.companyTarget.update({ where: { id: t.id }, data: { status: 'RESEARCHED' } });
      await this.audit.record({
        ...actor,
        action: 'company_target.updated',
        entityType: 'CompanyTarget',
        entityId: t.id,
        before: { status: 'NEW' },
        after: { status: 'RESEARCHED' },
      });
    }
    return targets.map((t) => t.id);
  }

  // R1 · P5: tras enriquecer (ambos modos) la certeza solo sube desde INSUFFICIENT_INFO.
  // Dentro de la transacción de escritura; la auditoría va después (auditCertainties).
  private async deriveCertainties(tx: Prisma.TransactionClient, companyId: string) {
    const targets = await tx.companyTarget.findMany({ where: { companyId }, select: { id: true } });
    const changes: { id: string; change: CertaintyChange }[] = [];
    for (const t of targets) {
      const change = await deriveCertainty(tx, t.id, companyId);
      if (change) changes.push({ id: t.id, change });
    }
    return changes;
  }

  private async auditCertainties(changes: { id: string; change: CertaintyChange }[]) {
    for (const { id, change } of changes) {
      await this.audit.record({
        ...CERTAINTY_ACTOR,
        action: 'company_target.certainty_derived',
        entityType: 'CompanyTarget',
        entityId: id,
        before: { certainty: change.before },
        after: { certainty: change.after, ...change.basis },
      });
    }
  }

  // Mismo patrón best-effort que el auto-assessment del alta del target.
  private async reassess(companyId: string, actor: Actor) {
    const targets = await this.prisma.companyTarget.findMany({ where: { companyId } });
    for (const t of targets) {
      try {
        const assessment = await this.assessments.create(
          { targetType: 'COMPANY_TARGET', targetId: t.id },
          'system',
        );
        if (typeof assessment?.score === 'number' && assessment.score !== t.fitScore) {
          await this.prisma.companyTarget.update({ where: { id: t.id }, data: { fitScore: assessment.score } });
          await this.audit.record({
            ...actor,
            action: 'company_target.scored',
            entityType: 'CompanyTarget',
            entityId: t.id,
            before: { fitScore: t.fitScore },
            after: { fitScore: assessment.score },
          });
        }
      } catch (err) {
        this.logger.warn(`re-assessment omitido para ${t.id}: ${(err as Error).message}`);
      }
    }
  }
}
