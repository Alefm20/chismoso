import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { OpportunitiesService } from '../opportunities/opportunities.service.js';
import { SearchDefinitionsService } from '../search-definitions/search-definitions.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanyTargetsService } from '../company-targets/company-targets.service.js';
import { findConnectorBySourceName } from './connectors/index.js';
import { SearchStoppedError } from './connectors/companies/types.js';
import { registerAtsBoardsProvider } from './ats-boards.js';
import {
  findCompanyConnectorBySourceName,
  type CompanyConnector,
  type DiscoveredCompany,
} from './connectors/companies/index.js';

type PendingRun = Awaited<ReturnType<PrismaService['discoveryRun']['findMany']>>[number] & {
  source: { name: string; path: string };
  searchDefinition?: { purpose: string | null };
};

type Relationship = 'EMPLOYER' | 'CLIENT' | 'BOTH';

// Solo corre en el proceso worker (DEC-001/DEC-007). Lee los DiscoveryRun
// abiertos (finishedAt null) en vez de consumir una cola pg-boss propia: el
// BackgroundTask ya existente (creado por triggerRuns) es lo que "Centro del
// agente" lee para mostrar progreso; este poller es lo único que faltaba
// para que alguien procese esos runs de verdad.
@Injectable()
export class DiscoveryWorkerService {
  private readonly logger = new Logger(DiscoveryWorkerService.name);
  // Un tick no empieza mientras el anterior sigue: una búsqueda de empresas
  // larga (muchas consultas a Overpass) duraría varios ticks y el mismo run
  // se procesaría en paralelo (carga duplicada y empresas duplicadas).
  private processing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly opportunities: OpportunitiesService,
    private readonly searchDefinitions: SearchDefinitionsService,
    private readonly companies: CompaniesService,
    private readonly companyTargets: CompanyTargetsService,
    // AC14: parada de emergencia.
    private readonly settings: SystemSettingsService,
  ) {
    // El conector ATS lee de la BD qué empresas tienen tablero.
    registerAtsBoardsProvider(this.prisma);
  }

  @Cron(CronExpression.EVERY_30_SECONDS)
  async processPendingRuns() {
    if (this.processing) return;
    this.processing = true;
    try {
      await this.processPendingRunsOnce();
    } finally {
      this.processing = false;
    }
  }

  private async processPendingRunsOnce() {
    // AC14: con la parada los runs siguen abiertos, sin marcar fallo ni tocar nada.
    if (await this.settings.pausedByKillSwitch('discovery-worker')) return;
    // Solo los runs abiertos de fuentes que consulta el worker: las de
    // executor AGENT las abre y cierra el agente por la API.
    const pending = await this.prisma.discoveryRun.findMany({
      where: { finishedAt: null, status: 'RUNNING', source: { executor: 'WORKER' } },
      include: { source: true, searchDefinition: { select: { purpose: true } } },
    });
    for (const run of pending) {
      // Fresco antes de cada run (cada uno escribe oportunidades/empresas).
      if (await this.settings.pausedByKillSwitch('discovery-worker')) return;
      await this.processRun(run);
    }
  }

  private async processRun(run: PendingRun) {
    const companyConnector = findCompanyConnectorBySourceName(run.source.name);
    if (companyConnector) {
      await this.processCompanyRun(run, companyConnector);
      return;
    }

    const connector = findConnectorBySourceName(run.source.name);
    if (!connector) {
      // Fuente sin conector todavía (Google Maps, prospección web): se cierra
      // como NO_CONNECTOR en vez de quedarse «en curso» para siempre.
      await this.searchDefinitions.markNoConnector(run.id);
      return;
    }

    // RULE-027: un fallo en esta fuente no afecta a los demás DiscoveryRun.
    try {
      const snapshot = run.paramsSnapshot as
        | { terms?: string[]; zones?: string[]; technologies?: string[] }
        | null;
      const items = await connector.fetch(
        snapshot
          ? { terms: snapshot.terms, zones: snapshot.zones, technologies: snapshot.technologies }
          : undefined,
      );
      let newCount = 0;
      let updatedCount = 0;
      let duplicateCount = 0;
      const seenUrls = new Set<string>();
      for (const item of items) {
        // La misma oferta repetida dentro de la respuesta de la fuente cuenta
        // como duplicada; una ya conocida de antes, como actualizada.
        if (seenUrls.has(item.originalUrl)) {
          duplicateCount += 1;
          continue;
        }
        seenUrls.add(item.originalUrl);
        const { created } = await this.opportunities.ingestForDiscovery(
          { ...item, sourceId: run.sourceId },
          'system',
        );
        if (created) newCount += 1;
        else updatedCount += 1;
      }

      await this.searchDefinitions.reportRunResult(run.id, {
        newCount,
        updatedCount,
        duplicateCount,
        finished: true,
      });
    } catch (err) {
      // Parada de emergencia a mitad: el run sigue abierto, sin marcar fallo.
      if (err instanceof SearchStoppedError) return;
      this.logger.error(`discovery_run ${run.id} (${run.source.name}) falló: ${(err as Error).message}`);
      await this.searchDefinitions.reportRunResult(run.id, {
        errorCount: 1,
        errors: { message: (err as Error).message },
        finished: true,
      });
    }
  }

  // Vía de empresas (OSM u Overture): cada negocio se reconcilia como
  // Company (RULE-013, por dominio / osmId / nombre+zona) y se crea un
  // CompanyTarget por SearchDefinition… salvo que la empresa ya tenga un
  // target de esa misma vía (cuenta como duplicado).
  private async processCompanyRun(run: PendingRun, connector: CompanyConnector) {
    try {
      const snapshot = (run.paramsSnapshot ?? {}) as {
        terms?: string[];
        zones?: string[];
        filters?: { relationship?: Relationship; limit?: number } | null;
      };
      const zone = snapshot.zones?.[0];
      if (!zone || !snapshot.terms?.length) throw new Error('búsqueda de empresas sin zona o categorías');
      // Sin relación explícita (búsqueda del Centro), sale del objetivo.
      const purpose = run.searchDefinition?.purpose;
      const relationship = snapshot.filters?.relationship ?? (purpose === 'EMPLOYERS' ? 'EMPLOYER' : 'CLIENT');
      const via = run.source.path === 'OVERTURE' ? 'OVERTURE' : 'OSM';
      const viaLabel = via === 'OVERTURE' ? 'Overture Maps' : 'OpenStreetMap';
      const warnings: string[] = [];
      const found = await connector.search({
        categories: snapshot.terms,
        zone,
        limit: snapshot.filters?.limit ?? 50,
        // AC14 también dentro de una búsqueda larga, entre consulta y consulta.
        shouldStop: () => this.settings.pausedByKillSwitch('discovery-worker'),
        // Fallo parcial: el run queda COMPLETED con lo obtenido y el aviso.
        onWarning: (w) => warnings.push(w),
      });

      let newCount = 0;
      let duplicateCount = 0;
      for (const item of found) {
        const company = await this.upsertCompany(item);
        // Un target por empresa y vía: si ya existe, cuenta como duplicado
        // aunque esta búsqueda pida otra relationship (no se actualiza la
        // del target existente; se cambia a mano desde Empresas).
        const existing = await this.prisma.companyTarget.findFirst({
          where: { companyId: company.id, path: via },
        });
        if (existing) {
          duplicateCount += 1;
          continue;
        }
        await this.companyTargets.create(
          {
            companyId: company.id,
            path: via,
            discoveredBy: via,
            relationship,
            searchDefinitionId: run.searchDefinitionId,
            priority: 0,
            reason: `Negocio local${item.category ? ` (${item.category})` : ''} encontrado en ${viaLabel} en ${zone}`,
          },
          'system',
        );
        newCount += 1;
      }

      await this.searchDefinitions.reportRunResult(run.id, {
        newCount,
        duplicateCount,
        ...(warnings.length ? { errors: { warnings } } : {}),
        finished: true,
      });
    } catch (err) {
      // Parada de emergencia a mitad: el run sigue abierto, sin marcar fallo.
      if (err instanceof SearchStoppedError) return;
      this.logger.error(`discovery_run ${run.id} (${run.source.name}) falló: ${(err as Error).message}`);
      await this.searchDefinitions.reportRunResult(run.id, {
        errorCount: 1,
        errors: { message: (err as Error).message },
        finished: true,
      });
    }
  }

  private async upsertCompany(item: DiscoveredCompany) {
    const domain = domainOf(item.website);
    const company = await this.companies.findOrCreate(
      {
        name: item.name,
        osmId: item.osmId,
        domain,
        website: item.website && domain ? item.website : undefined,
        industry: item.category,
        type: 'SMB',
        lat: item.lat,
        lng: item.lng,
        address: item.address,
        city: item.city,
        country: item.country,
        phone: item.phone,
      },
      'system',
    );
    // Empresa ya conocida por otra vía: completa solo lo que le falte.
    const missing = Object.fromEntries(
      (['lat', 'lng', 'address', 'city', 'country', 'phone'] as const)
        .filter((k) => company[k] == null && item[k] != null)
        .map((k) => [k, item[k]]),
    );
    const osmIdFree =
      !company.osmId &&
      item.osmId &&
      !(await this.prisma.company.findUnique({ where: { osmId: item.osmId } }));
    const osmId = osmIdFree ? { osmId: item.osmId } : {};
    const updated =
      Object.keys(missing).length || Object.keys(osmId).length
        ? await this.prisma.company.update({ where: { id: company.id }, data: { ...missing, ...osmId } })
        : company;
    if (item.email) {
      const known = await this.prisma.contactChannel.findFirst({
        where: { companyId: company.id, type: 'EMAIL', value: item.email },
      });
      if (!known) {
        await this.prisma.contactChannel.create({
          data: { companyId: company.id, type: 'EMAIL', value: item.email },
        });
      }
    }
    return updated;
  }
}

function domainOf(website: string | undefined): string | undefined {
  if (!website) return undefined;
  try {
    return new URL(website).hostname.replace(/^www\./, '').toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}
