import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { TasksService } from '../../core/tasks/tasks.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { SearchFrequency, TriggerKind } from '../../generated/prisma/enums.js';
import type {
  CreateSearchDefinitionInput,
  ReportRunResultInput,
  UpdateSearchDefinitionInput,
} from './search-definitions.schemas.js';
import { ACTIVITY_RECENT_MS, groupRunsIntoLaunches } from './activity.js';
import {
  computeNextRunAt,
  hasExecutor,
  scheduleWindowKey,
  sourceBlockReason,
  type TriggerCheckSource,
} from './triggers.js';

const RUN_SOURCE_SELECT = { id: true, name: true, path: true, executor: true } as const;

@Injectable()
export class SearchDefinitionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tasks: TasksService,
    // AC14: parada de emergencia.
    private readonly settings: SystemSettingsService,
  ) {}

  async list() {
    const definitions = await this.prisma.searchDefinition.findMany({
      include: {
        sources: { include: { source: true } },
        runs: {
          orderBy: { startedAt: 'desc' },
          take: 1,
          include: { source: { select: RUN_SOURCE_SELECT } },
        },
      },
      orderBy: [{ lastRunAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    });
    return definitions.map(({ runs, ...definition }) => ({ ...definition, lastRun: runs[0] ?? null }));
  }

  async create(input: CreateSearchDefinitionInput, client: ClientName) {
    const { sourceIds, ...rest } = input;
    const sources = await this.prisma.jobSource.findMany({ where: { id: { in: sourceIds } } });
    if (sources.length !== new Set(sourceIds).size) throw new NotFoundException('source not found');
    this.assertTriggersAllowed(rest.triggers, sources);
    if (rest.purpose) {
      const purpose = rest.purpose;
      const missing = sources.filter((s) => !s.purposes.includes(purpose));
      if (missing.length > 0) {
        throw new ConflictException(
          missing.map((s) => `la fuente «${s.name}» no sirve para el objetivo ${purpose}`).join('; '),
        );
      }
    }

    const definition = await this.prisma.searchDefinition.create({
      data: {
        ...rest,
        filters: rest.filters as Prisma.InputJsonValue | undefined,
        nextRunAt: this.nextRunFor(rest.triggers, rest.frequency ?? null, new Date()),
        sources: { create: sourceIds.map((sourceId) => ({ sourceId })) },
      },
      include: { sources: { include: { source: true } } },
    });

    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'search_definition.created',
      entityType: 'SearchDefinition',
      entityId: definition.id,
      after: { name: definition.name, path: definition.path, triggers: definition.triggers },
    });

    return definition;
  }

  async update(id: string, input: UpdateSearchDefinitionInput, client: ClientName) {
    const current = await this.prisma.searchDefinition.findUnique({
      where: { id },
      include: { sources: { include: { source: true } } },
    });
    if (!current) throw new NotFoundException('search definition not found');

    const triggers = input.triggers ?? current.triggers;
    const frequency = input.frequency === undefined ? current.frequency : input.frequency;
    if (triggers.includes('SCHEDULED') && !frequency) {
      throw new ConflictException('el activador SCHEDULED necesita una frecuencia');
    }
    if (input.triggers) this.assertTriggersAllowed(triggers, current.sources.map((s) => s.source));

    const schedulingChanged = input.triggers !== undefined || input.frequency !== undefined;
    const definition = await this.prisma.searchDefinition.update({
      where: { id },
      data: {
        ...input,
        filters: input.filters as Prisma.InputJsonValue | undefined,
        nextRunAt: schedulingChanged ? this.nextRunFor(triggers, frequency, new Date()) : undefined,
      },
    });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'search_definition.updated',
      entityType: 'SearchDefinition',
      entityId: id,
      after: input as Prisma.InputJsonValue,
    });
    return definition;
  }

  // Elimina la búsqueda con sus fuentes vinculadas y su historial de
  // ejecuciones. Lo que encontró se conserva: las empresas objetivo solo
  // pierden el vínculo (las ofertas no dependen de la búsqueda). No se
  // borra mientras alguna ejecución siga en curso.
  async remove(id: string, client: ClientName) {
    const definition = await this.prisma.searchDefinition.findUnique({
      where: { id },
      include: { _count: { select: { runs: true } } },
    });
    if (!definition) throw new NotFoundException('search definition not found');
    const running = await this.prisma.discoveryRun.count({
      where: { searchDefinitionId: id, status: 'RUNNING' },
    });
    if (running > 0) {
      throw new ConflictException('la búsqueda tiene ejecuciones en curso; espera a que terminen');
    }

    await this.prisma.$transaction([
      this.prisma.companyTarget.updateMany({
        where: { searchDefinitionId: id },
        data: { searchDefinitionId: null },
      }),
      this.prisma.discoveryRun.deleteMany({ where: { searchDefinitionId: id } }),
      this.prisma.searchDefinitionSource.deleteMany({ where: { searchDefinitionId: id } }),
      this.prisma.searchDefinition.delete({ where: { id } }),
    ]);

    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'search_definition.deleted',
      entityType: 'SearchDefinition',
      entityId: id,
      before: { name: definition.name, path: definition.path, runs: definition._count.runs },
    });
  }

  async listRuns(searchDefinitionId: string) {
    return this.prisma.discoveryRun.findMany({
      where: { searchDefinitionId },
      orderBy: { startedAt: 'desc' },
      include: { source: { select: RUN_SOURCE_SELECT } },
    });
  }

  // Lanza la búsqueda por un activador. Reglas del Centro de búsqueda:
  // la búsqueda debe estar activa y tener ese activador habilitado, y cada
  // fuente debe estar habilitada y admitirlo. Manual/agente: si alguna
  // fuente no puede, se rechaza todo (409) para que la persona lo vea.
  // Programado: las fuentes que no pueden quedan como run FAILED con el
  // motivo, sin frenar al resto (RULE-027).
  async triggerRuns(searchDefinitionId: string, client: ClientName | 'system', trigger: TriggerKind = 'MANUAL') {
    // AC14: la persona (web) siempre puede lanzar la suya; el agente y el sistema, no con la parada.
    if (client !== 'web') await this.settings.assertEffectsAllowed('search.trigger', { type: client === 'plugin' ? 'AGENT' : 'SYSTEM', id: client });
    const definition = await this.prisma.searchDefinition.findUnique({
      where: { id: searchDefinitionId },
      include: { sources: { include: { source: true } } },
    });
    if (!definition) throw new NotFoundException('search definition not found');
    if (!definition.active) throw new ConflictException('la búsqueda está desactivada');
    if (!definition.triggers.includes(trigger)) {
      throw new ConflictException(`la búsqueda no tiene habilitado el activador ${trigger}`);
    }

    const sources = definition.sources.map((s) => s.source);
    const blocked = sources
      .map((source) => ({ source, reason: sourceBlockReason(source, trigger) }))
      .filter((b): b is { source: (typeof sources)[number]; reason: string } => b.reason !== null);
    if (trigger !== 'SCHEDULED' && blocked.length > 0) {
      throw new ConflictException(blocked.map((b) => b.reason).join('; '));
    }

    const now = new Date();
    const paramsSnapshot = {
      terms: definition.terms,
      zones: definition.zones,
      technologies: definition.technologies,
      filters: definition.filters ?? null,
    } as Prisma.InputJsonValue;
    const windowKey =
      trigger === 'SCHEDULED' && definition.frequency
        ? `w${scheduleWindowKey(definition.frequency, now)}`
        : `${now.getTime()}`;

    const runs = [];
    for (const source of sources) {
      const reason = blocked.find((b) => b.source.id === source.id)?.reason;
      const base = { searchDefinitionId, sourceId: source.id, trigger, paramsSnapshot };

      if (reason) {
        runs.push(
          await this.prisma.discoveryRun.create({
            data: { ...base, status: 'FAILED', finishedAt: now, errorCount: 1, errors: { message: reason } },
          }),
        );
        continue;
      }
      if (!hasExecutor(source)) {
        // Fuente sin conector todavía: se registra y se cierra, en vez de
        // dejarla «en curso» para siempre.
        runs.push(
          await this.prisma.discoveryRun.create({
            data: { ...base, status: 'NO_CONNECTOR', finishedAt: now },
          }),
        );
        continue;
      }

      const task = await this.tasks.create({
        type: 'discovery_run',
        idempotencyKey: `discovery_run:${searchDefinitionId}:${source.id}:${trigger}:${windowKey}`,
        executor: source.executor === 'AGENT' ? 'CLAUDE_CODE' : 'SYSTEM',
      });
      runs.push(await this.prisma.discoveryRun.create({ data: { ...base, taskId: task.id } }));
    }

    await this.prisma.searchDefinition.update({
      where: { id: searchDefinitionId },
      data: {
        lastRunAt: now,
        nextRunAt: this.nextRunFor(definition.triggers, definition.frequency, now),
      },
    });

    await this.audit.record({
      actorType: client === 'system' ? 'SYSTEM' : client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'search_definition.run_triggered',
      entityType: 'SearchDefinition',
      entityId: searchDefinitionId,
      after: { trigger, runIds: runs.map((r) => r.id) },
    });

    return runs;
  }

  async reportRunResult(runId: string, input: ReportRunResultInput) {
    const existing = await this.prisma.discoveryRun.findUnique({ where: { id: runId } });
    if (!existing) throw new NotFoundException('discovery run not found');

    const errorCount = input.errorCount ?? existing.errorCount;
    const run = await this.prisma.discoveryRun.update({
      where: { id: runId },
      data: {
        newCount: input.newCount,
        updatedCount: input.updatedCount,
        duplicateCount: input.duplicateCount,
        errorCount: input.errorCount,
        errors: input.errors as Prisma.InputJsonValue | undefined,
        finishedAt: input.finished ? new Date() : undefined,
        status: input.finished ? (errorCount ? 'FAILED' : 'COMPLETED') : undefined,
      },
    });

    if (input.finished && run.taskId) {
      await this.tasks.markStatus(run.taskId, errorCount ? 'FAILED' : 'COMPLETED');
    }
    if (input.finished) {
      // El catálogo enseña si la fuente responde según su último intento.
      const message = errorCount
        ? typeof (input.errors as { message?: unknown } | undefined)?.message === 'string'
          ? ((input.errors as { message: string }).message)
          : 'la última ejecución falló'
        : null;
      await this.prisma.jobSource.update({
        where: { id: run.sourceId },
        data: { lastCheckedAt: new Date(), lastError: message },
      });
    }

    return run;
  }

  // Actividad para la bandeja de la web: lo que sigue en curso y lo que
  // terminó hace poco, agrupado por lanzamiento (lo lance quien lo lance).
  async activity(now = new Date()) {
    const since = new Date(now.getTime() - ACTIVITY_RECENT_MS);
    const runs = await this.prisma.discoveryRun.findMany({
      where: { OR: [{ status: 'RUNNING' }, { finishedAt: { gte: since } }, { startedAt: { gte: since } }] },
      include: { searchDefinition: { select: { name: true } }, source: { select: { name: true } } },
      orderBy: { startedAt: 'desc' },
      take: 200,
    });
    return groupRunsIntoLaunches(runs);
  }

  // Marca como cerrado sin conector un run que el worker no puede consultar
  // (runs abiertos de antes de que existiera este estado).
  async markNoConnector(runId: string) {
    return this.prisma.discoveryRun.update({
      where: { id: runId },
      data: { status: 'NO_CONNECTOR', finishedAt: new Date() },
    });
  }

  private nextRunFor(triggers: TriggerKind[], frequency: SearchFrequency | null, from: Date) {
    return triggers.includes('SCHEDULED') && frequency ? computeNextRunAt(frequency, from) : null;
  }

  private assertTriggersAllowed(triggers: TriggerKind[], sources: TriggerCheckSource[]) {
    const problems = sources.flatMap((source) =>
      triggers
        .filter((t) => !source.allowedTriggers.includes(t))
        .map((t) => `la fuente «${source.name}» no admite el activador ${t}`),
    );
    if (problems.length > 0) throw new ConflictException(problems.join('; '));
  }
}
