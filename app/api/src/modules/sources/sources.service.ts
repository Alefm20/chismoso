import { Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { CreateSourceInput, UpdateSourceInput } from './sources.schemas.js';
import { defaultAllowedTriggers, defaultPurposes } from '../search-definitions/triggers.js';
import { BUILTIN_SOURCES } from './builtin-sources.js';
import { registerAtsBoardsProvider } from './ats-boards.js';
import { findAnyConnector, sourceHealth } from './health.js';
import type { CompanyConnector } from './connectors/companies/types.js';
import type { SourceConnector } from './connectors/types.js';

// Consulta mínima para «Probar fuente»: lo justo para saber si responde.
const PROBE_COMPANY_PARAMS = { categories: ['dentistas'], zone: 'Madrid', limit: 1 };

@Injectable()
export class SourcesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit() {
    registerAtsBoardsProvider(this.prisma);
    await this.ensureBuiltinSources();
  }

  // Crea las fuentes del sistema si faltan; no pisa lo que haya cambiado
  // la persona (enabled, activadores).
  async ensureBuiltinSources() {
    for (const source of BUILTIN_SOURCES) {
      await this.prisma.jobSource.upsert({ where: { name: source.name }, update: {}, create: source });
    }
  }

  async list() {
    const sources = await this.prisma.jobSource.findMany({ orderBy: { name: 'asc' } });
    return sources.map((source) => ({ ...source, health: sourceHealth(source) }));
  }

  // «Probar fuente»: una consulta mínima al conector; guarda el resultado
  // como último intento para que el catálogo muestre si está disponible.
  async test(id: string) {
    const source = await this.prisma.jobSource.findUnique({ where: { id } });
    if (!source) throw new NotFoundException('source not found');
    const health = sourceHealth(source);
    if (health === 'NO_CONNECTOR' || health === 'MISSING_KEY' || health === 'AGENT') {
      return { ok: false, health, results: 0, error: null };
    }

    const connector = findAnyConnector(source.name) as SourceConnector | CompanyConnector;
    let results = 0;
    let error: string | null = null;
    try {
      const items =
        'fetch' in connector ? await connector.fetch() : await connector.search(PROBE_COMPANY_PARAMS);
      results = items.length;
    } catch (err) {
      error = (err as Error).message;
    }
    const updated = await this.recordCheck(id, error);
    return { ok: error === null, health: sourceHealth(updated), results, error };
  }

  // Lo usan la prueba manual y el worker al cerrar cada ejecución.
  async recordCheck(id: string, error: string | null) {
    return this.prisma.jobSource.update({
      where: { id },
      data: { lastCheckedAt: new Date(), lastError: error },
    });
  }

  async create(input: CreateSourceInput, client: ClientName) {
    const source = await this.prisma.jobSource.create({
      data: {
        ...input,
        allowedTriggers: input.allowedTriggers ?? defaultAllowedTriggers(input.path, input.access),
        purposes: input.purposes ?? defaultPurposes(input.path),
      },
    });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'source.created',
      entityType: 'JobSource',
      entityId: source.id,
      after: { name: source.name, path: source.path, access: source.access },
    });
    return source;
  }

  async update(id: string, input: UpdateSourceInput, client: ClientName) {
    const before = await this.prisma.jobSource.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('source not found');
    const source = await this.prisma.jobSource.update({ where: { id }, data: input });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'source.updated',
      entityType: 'JobSource',
      entityId: id,
      before: { enabled: before.enabled, allowedTriggers: before.allowedTriggers },
      after: { enabled: source.enabled, allowedTriggers: source.allowedTriggers },
    });
    return source;
  }
}
