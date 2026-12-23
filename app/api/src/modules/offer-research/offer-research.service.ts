import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { TasksService } from '../../core/tasks/tasks.service.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  RobotsBlockedError,
  createWebScraper,
  isLinkedinHost,
  type PageReader,
} from '../sources/connectors/companies/web-scraper.js';
import { extractCompanyInfo, extractOfferSections, htmlToLines, type CompanyInfo, type OfferSections } from './offer-extract.js';

// B3a / DEC-106: investigación de una oferta y su empresa en segundo plano,
// con el patrón de company-enrichment. Aislada del Perfil y de los CV: este
// módulo no lee ni recibe datos de la persona. RULE-008: solo páginas públicas
// con robots.txt y sin LinkedIn. Extracción determinista, sin LLM.
export const RESEARCH_TASK_TYPE = 'offer_research';
export const RESEARCH_REUSE_DAYS = 30;
export const RESEARCH_STALE_MINUTES_DEFAULT = 15;
export const RESEARCH_BATCH_MAX = 10;
const WORKER = 'offer-research-worker';
const EXCERPT_MAX = 500;
const DAY_MS = 86_400_000;

function staleMinutes() {
  const v = Number(process.env.OFFER_RESEARCH_STALE_MINUTES);
  return Number.isFinite(v) && v > 0 ? v : RESEARCH_STALE_MINUTES_DEFAULT;
}

export interface ResearchSource {
  url: string;
  fetchedAt: string;
  excerpt: string;
}

export interface ResearchResult {
  summary: { role: string } & OfferSections & { company: CompanyInfo };
  sources: ResearchSource[];
  warnings: string[];
}

function actorFor(client: ClientName) {
  return client === 'plugin' ? ('AGENT' as const) : ('PERSON' as const);
}

function isHttp(url: string) {
  return /^https?:\/\//i.test(url);
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function websiteOf(company: { website: string | null; domain: string | null }) {
  if (company.website) return company.website;
  if (company.domain) return `https://${company.domain}/`;
  return null;
}

@Injectable()
export class OfferResearchService {
  private readonly logger = new Logger(OfferResearchService.name);
  // Una sola instancia: rate limit por dominio y caché de robots.txt compartidos.
  private reader: PageReader | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tasks: TasksService,
    // AC14: parada de emergencia.
    private readonly settings: SystemSettingsService,
  ) {}

  private getReader() {
    this.reader ??= createWebScraper();
    return this.reader;
  }

  async enqueue(opportunityId: string, client: ClientName) {
    if (client === 'plugin') await this.settings.assertEffectsAllowed('offer_research.enqueue', { type: 'AGENT', id: client });
    const opportunity = await this.prisma.jobOpportunity.findUnique({ where: { id: opportunityId } });
    if (!opportunity) throw new NotFoundException('opportunity not found');

    // Reutiliza la investigación completada hace menos de 30 días.
    const since = new Date(Date.now() - RESEARCH_REUSE_DAYS * DAY_MS);
    const fresh = await this.prisma.opportunityResearch.findFirst({
      where: { opportunityId, status: 'COMPLETED', finishedAt: { gte: since } },
      orderBy: { finishedAt: 'desc' },
    });
    if (fresh) return { ...fresh, reused: true };

    // Si ya hay una en curso (y no colgada), se devuelve esa.
    await this.failStale();
    const pending = await this.prisma.opportunityResearch.findFirst({
      where: { opportunityId, status: { in: ['QUEUED', 'RUNNING'] } },
      orderBy: { createdAt: 'desc' },
    });
    if (pending) return { ...pending, reused: false };

    const task = await this.tasks.create({
      type: RESEARCH_TASK_TYPE,
      idempotencyKey: `${RESEARCH_TASK_TYPE}:${opportunityId}:${Date.now()}`,
      executor: 'SYSTEM',
      maxAttempts: 1,
    });
    const research = await this.prisma.opportunityResearch.create({ data: { opportunityId, taskId: task.id } });
    await this.audit.record({
      actorType: actorFor(client),
      actorId: client,
      action: 'opportunity.research_requested',
      entityType: 'JobOpportunity',
      entityId: opportunityId,
      after: { researchId: research.id },
    });
    return { ...research, reused: false };
  }

  async latestFor(opportunityId: string) {
    const opportunity = await this.prisma.jobOpportunity.findUnique({ where: { id: opportunityId }, select: { id: true } });
    if (!opportunity) throw new NotFoundException('opportunity not found');
    const research = await this.prisma.opportunityResearch.findFirst({
      where: { opportunityId },
      orderBy: { createdAt: 'desc' },
    });
    if (!research) throw new NotFoundException('opportunity has no research');
    return research;
  }

  // Marca FAILED los QUEUED/RUNNING más antiguos que el umbral.
  async failStale() {
    const cutoff = new Date(Date.now() - staleMinutes() * 60_000);
    const stale = await this.prisma.opportunityResearch.findMany({
      where: { status: { in: ['QUEUED', 'RUNNING'] }, createdAt: { lt: cutoff } },
    });
    let count = 0;
    for (const r of stale) {
      const error = `stale: sin terminar tras ${staleMinutes()} minutos (${r.status})`;
      const updated = await this.prisma.opportunityResearch.updateMany({
        where: { id: r.id, status: r.status },
        data: { status: 'FAILED', error, finishedAt: new Date() },
      });
      if (!updated.count) continue;
      count++;
      await this.tasks.markStatus(r.taskId, 'FAILED', { error });
      this.logger.warn(`investigación ${r.id} marcada como colgada (${r.status})`);
    }
    return count;
  }

  // Solo en el worker. Devuelve el número de investigaciones procesadas.
  async processPending() {
    // AC14: con la parada no se cierra, reclama ni procesa nada.
    if (await this.settings.pausedByKillSwitch(WORKER)) return 0;
    await this.failStale();
    const pending = await this.prisma.opportunityResearch.findMany({
      where: { status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
      take: RESEARCH_BATCH_MAX,
    });
    let processed = 0;
    for (const r of pending) {
      if (await this.settings.pausedByKillSwitch(WORKER)) break;
      if (await this.process(r.id)) processed++;
    }
    return processed;
  }

  // Reclamo atómico QUEUED -> RUNNING.
  async process(id: string) {
    if (await this.settings.pausedByKillSwitch(WORKER)) return false;
    const claimed = await this.prisma.opportunityResearch.updateMany({
      where: { id, status: 'QUEUED' },
      data: { status: 'RUNNING' },
    });
    if (!claimed.count) return false;
    const research = await this.prisma.opportunityResearch.findUniqueOrThrow({
      where: { id },
      include: { opportunity: { include: { company: true } } },
    });
    await this.tasks.markStatus(research.taskId, 'RUNNING');
    try {
      const result = await this.investigate(research.opportunity);
      await this.prisma.opportunityResearch.update({
        where: { id },
        data: { status: 'COMPLETED', result: result as unknown as Prisma.InputJsonValue, finishedAt: new Date() },
      });
      await this.tasks.markStatus(research.taskId, 'COMPLETED', { progress: 100 });
    } catch (err) {
      const message = (err as Error).message;
      this.logger.warn(`investigación ${id} falló: ${message}`);
      await this.prisma.opportunityResearch.update({
        where: { id },
        data: { status: 'FAILED', error: message, finishedAt: new Date() },
      });
      await this.tasks.markStatus(research.taskId, 'FAILED', { error: message });
    }
    return true;
  }

  // Lee una fuente web; cualquier fallo (LinkedIn, robots, red, no HTML) se
  // convierte en aviso y devuelve undefined.
  private async readSource(label: string, url: string, warnings: string[]) {
    if (isLinkedinHost(hostOf(url))) {
      warnings.push(`${label}: LinkedIn no se lee (RULE-008): ${url}`);
      return undefined;
    }
    try {
      return await this.getReader().readPage(url);
    } catch (err) {
      warnings.push(
        err instanceof RobotsBlockedError
          ? `${label}: robots.txt no permite leer ${url}`
          : `${label}: no se pudo leer ${url}: ${(err as Error).message}`,
      );
      return undefined;
    }
  }

  private async investigate(opportunity: {
    title: string;
    description: string | null;
    requirements: string | null;
    originalUrl: string;
    company: { website: string | null; domain: string | null; description: string | null; industry: string | null; size: string | null };
  }): Promise<ResearchResult> {
    const warnings: string[] = [];
    const sources: ResearchSource[] = [];
    const addSource = (url: string, text: string) =>
      sources.push({ url, fetchedAt: new Date().toISOString(), excerpt: text.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_MAX) });

    const stored = [opportunity.description, opportunity.requirements].filter(Boolean).join('\n').trim();

    // 1. Página de la oferta (las manual:<hash> no se leen).
    let offerLines: string[] = [];
    let offerSource: string | undefined;
    if (isHttp(opportunity.originalUrl)) {
      const page = await this.readSource('Oferta', opportunity.originalUrl, warnings);
      if (page) {
        offerLines = htmlToLines(page.html);
        offerSource = page.url;
        addSource(page.url, offerLines.join(' '));
      }
    }
    if (offerLines.join(' ').length < 200 && stored) {
      // Sin página (o casi vacía): se usa la descripción guardada.
      offerLines = stored.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!offerSource) addSource(opportunity.originalUrl, stored);
    }

    // 2. Web pública de la empresa.
    let companyHtml: string | undefined;
    const website = websiteOf(opportunity.company);
    if (!website) {
      warnings.push('Empresa: no tiene web que leer');
    } else {
      const page = await this.readSource('Empresa', website, warnings);
      if (page) {
        companyHtml = page.html;
        addSource(page.url, htmlToLines(page.html).join(' '));
      }
    }

    if (sources.length === 0) {
      throw new Error(`no se pudo leer ninguna fuente y la oferta no tiene descripción guardada (${warnings.join('; ') || 'sin avisos'})`);
    }

    return {
      summary: {
        role: opportunity.title,
        ...extractOfferSections(offerLines),
        company: extractCompanyInfo(companyHtml, opportunity.company),
      },
      sources,
      warnings,
    };
  }
}
