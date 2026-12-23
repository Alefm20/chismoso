import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { SearchDefinitionsService } from '../search-definitions/search-definitions.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { COMPANY_CATEGORIES, findCategory } from '../sources/connectors/companies/company-categories.js';
import { OSM_SOURCE_NAME } from '../sources/connectors/companies/osm.js';
import { BUILTIN_SOURCES, WEB_AGENT_SOURCE_NAME } from '../sources/builtin-sources.js';
import { purposeForRelationship, sourceBlockReason } from '../search-definitions/triggers.js';
import type {
  CompanySearchFilters,
  LaunchAgentWebSearchInput,
  LaunchCompanySearchInput,
} from './company-searches.schemas.js';

@Injectable()
export class CompanySearchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly searchDefinitions: SearchDefinitionsService,
    // AC14: parada de emergencia.
    private readonly settings: SystemSettingsService,
  ) {}

  categories() {
    return COMPANY_CATEGORIES.map(({ key, label }) => ({ key, label }));
  }

  // Crea la búsqueda (path OSM) en el Centro de búsqueda y la lanza con el
  // activador de quien llama (web → MANUAL, plugin → AGENT); las reglas de
  // fuente habilitada y activadores admitidos las aplica triggerRuns.
  // `origin`: al confirmar una propuesta del agente, la persona la ejecuta pero cuenta como búsqueda del agente.
  async launch(input: LaunchCompanySearchInput, client: ClientName, origin?: 'AGENT' | 'MANUAL') {
    if (client === 'plugin') await this.settings.assertEffectsAllowed('company_search.launch', { type: 'AGENT', id: client });
    const source = await this.ensureOsmSource();
    if (!source.enabled) throw new BadRequestException('la fuente OpenStreetMap está desactivada');
    const trigger = origin ?? (client === 'plugin' ? 'AGENT' : 'MANUAL');

    const labels = input.categories.map((key) => findCategory(key)?.label ?? key);
    const filters: CompanySearchFilters = {
      kind: 'companies',
      relationship: input.relationship,
      limit: input.limit,
    };
    const definition = await this.searchDefinitions.create(
      {
        name: `Empresas: ${labels.join(', ')} en ${input.zone}`,
        path: 'OSM',
        sourceIds: [source.id],
        terms: input.categories,
        zones: [input.zone],
        technologies: [],
        filters: { ...filters },
        triggers: [trigger],
        purpose: purposeForRelationship(input.relationship),
      },
      client,
    );
    const [run] = await this.searchDefinitions.triggerRuns(definition.id, client, trigger);
    return this.getRun(run.id);
  }

  async getRun(id: string) {
    const run = await this.prisma.discoveryRun.findUnique({
      where: { id },
      include: { searchDefinition: true, task: true },
    });
    if (!run || run.searchDefinition.path !== 'OSM') throw new NotFoundException('company search run not found');
    return { ...run, status: run.finishedAt ? (run.errorCount ? 'FAILED' : 'COMPLETED') : 'RUNNING' };
  }

  // Búsqueda web del agente por el Centro de búsqueda: crea la búsqueda en
  // la fuente «Web (agente)» y abre su run con el activador de quien llama.
  // Solo el plugin puede (la fuente solo admite AGENT); si la persona la
  // desactivó en el Centro, triggerRuns responde 409.
  async launchAgentWeb(input: LaunchAgentWebSearchInput, client: ClientName) {
    if (client === 'plugin') await this.settings.assertEffectsAllowed('agent_web_search.launch', { type: 'AGENT', id: client });
    const source = await this.ensureBuiltin(WEB_AGENT_SOURCE_NAME);
    const trigger = client === 'plugin' ? 'AGENT' : 'MANUAL';
    // Se comprueba antes de crear nada para no dejar búsquedas huérfanas.
    const blocked = sourceBlockReason(source, trigger);
    if (blocked) throw new ConflictException(blocked);
    const label = [...input.technologies, ...input.terms].slice(0, 4).join(', ') || 'web';
    const definition = await this.searchDefinitions.create(
      {
        name: input.name ?? `Web (agente): ${label}${input.zones.length ? ` en ${input.zones.join(', ')}` : ''}`,
        path: 'WEB_PROSPECTING',
        sourceIds: [source.id],
        terms: input.terms,
        zones: input.zones,
        technologies: input.technologies,
        filters: { kind: 'agent_web', relationship: input.relationship },
        triggers: ['AGENT'],
        purpose: purposeForRelationship(input.relationship),
      },
      client,
    );
    const [run] = await this.searchDefinitions.triggerRuns(definition.id, client, trigger);
    return { searchDefinitionId: definition.id, runId: run.id, sourceId: source.id };
  }

  private async ensureOsmSource() {
    return this.ensureBuiltin(OSM_SOURCE_NAME);
  }

  private async ensureBuiltin(name: string) {
    const create = BUILTIN_SOURCES.find((s) => s.name === name);
    if (!create) throw new Error(`fuente del sistema desconocida: ${name}`);
    return this.prisma.jobSource.upsert({ where: { name }, update: {}, create });
  }
}
