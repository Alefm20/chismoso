import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { SearchDefinitionsService } from '../search-definitions/search-definitions.service.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { computeNextRunAt } from '../search-definitions/triggers.js';

// Activador SCHEDULED del Centro de búsqueda. Solo corre en el proceso
// worker (como DiscoveryWorkerService). Cada minuto lanza las búsquedas
// activas con SCHEDULED cuyo nextRunAt ya pasó; las reglas de fuente
// (habilitada, admite SCHEDULED) las aplica triggerRuns.
@Injectable()
export class SearchSchedulerService {
  private readonly logger = new Logger(SearchSchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly definitions: SearchDefinitionsService,
    // AC14: parada de emergencia (obligatoria: sin proveedor, Nest no arranca).
    private readonly settings: SystemSettingsService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    await this.runDue(new Date());
  }

  async runDue(now: Date) {
    // AC14: con la parada no se lee ni se reclama nada (nextRunAt queda intacto: al levantarla, salen).
    if (await this.settings.pausedByKillSwitch('search-scheduler')) return;
    const due = await this.prisma.searchDefinition.findMany({
      where: { active: true, triggers: { has: 'SCHEDULED' }, nextRunAt: { lte: now } },
      select: { id: true, frequency: true, nextRunAt: true },
    });

    for (const definition of due) {
      if (!definition.frequency || !definition.nextRunAt) continue;
      // Fresco antes de cada búsqueda: la parada puede llegar a mitad del lote.
      if (await this.settings.pausedByKillSwitch('search-scheduler')) return;
      // Reclamo optimista: solo un worker consigue mover nextRunAt desde el
      // valor que leyó; los demás (o un reinicio) ven count 0 y no lanzan.
      const claimed = await this.prisma.searchDefinition.updateMany({
        where: { id: definition.id, nextRunAt: definition.nextRunAt },
        data: { nextRunAt: computeNextRunAt(definition.frequency, now) },
      });
      if (claimed.count === 0) continue;

      try {
        await this.definitions.triggerRuns(definition.id, 'system', 'SCHEDULED');
      } catch (err) {
        // RULE-027: el fallo de una búsqueda no frena a las demás.
        this.logger.error(`búsqueda programada ${definition.id} no se pudo lanzar: ${(err as Error).message}`);
      }
    }
  }
}
