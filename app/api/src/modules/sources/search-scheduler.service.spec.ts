import { describe, expect, it, vi } from 'vitest';
import { SearchSchedulerService } from './search-scheduler.service.js';
import { computeNextRunAt, scheduleWindowKey } from '../search-definitions/triggers.js';

const NOW = new Date('2026-11-22T08:00:00Z');

function fakes(due: { id: string; frequency: 'DAILY'; nextRunAt: Date }[], claimed: number[] = [], paused = false) {
  let call = 0;
  const prisma = {
    searchDefinition: {
      findMany: vi.fn().mockResolvedValue(due),
      updateMany: vi.fn().mockImplementation(() => Promise.resolve({ count: claimed[call++] ?? 1 })),
    },
  };
  const definitions = { triggerRuns: vi.fn().mockResolvedValue([]) };
  const settings = { pausedByKillSwitch: vi.fn().mockResolvedValue(paused) };
  const service = new SearchSchedulerService(prisma as never, definitions as never, settings as never);
  return { prisma, definitions, service, settings };
}

describe('computeNextRunAt', () => {
  it('suma la frecuencia al instante dado', () => {
    expect(computeNextRunAt('DAILY', NOW).toISOString()).toBe('2026-11-23T08:00:00.000Z');
    expect(computeNextRunAt('EVERY_12H', NOW).toISOString()).toBe('2026-11-22T20:00:00.000Z');
    expect(computeNextRunAt('WEEKLY', NOW).toISOString()).toBe('2026-11-29T08:00:00.000Z');
  });

  it('scheduleWindowKey es igual dentro de la misma ventana y cambia en la siguiente', () => {
    const later = new Date(NOW.getTime() + 60_000);
    expect(scheduleWindowKey('DAILY', NOW)).toBe(scheduleWindowKey('DAILY', later));
    expect(scheduleWindowKey('DAILY', computeNextRunAt('DAILY', NOW))).toBe(
      scheduleWindowKey('DAILY', NOW) + 1,
    );
  });
});

describe('SearchSchedulerService · parada de emergencia (AC14)', () => {
  const due = [{ id: 'd1', frequency: 'DAILY' as const, nextRunAt: new Date(NOW.getTime() - 1000) }];

  it('con la parada activa no lee, no reclama (nextRunAt intacto) ni lanza nada', async () => {
    const { prisma, definitions, service, settings } = fakes(due, [], true);
    await service.runDue(NOW);
    expect(settings.pausedByKillSwitch).toHaveBeenCalledWith('search-scheduler');
    expect(prisma.searchDefinition.findMany).not.toHaveBeenCalled();
    expect(prisma.searchDefinition.updateMany).not.toHaveBeenCalled();
    expect(definitions.triggerRuns).not.toHaveBeenCalled();
  });

  it('se comprueba otra vez antes de cada búsqueda: si la parada llega a mitad, el resto no sale', async () => {
    const two = [...due, { id: 'd2', frequency: 'DAILY' as const, nextRunAt: new Date(NOW.getTime() - 1000) }];
    const { definitions, service, settings } = fakes(two);
    settings.pausedByKillSwitch.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
    await service.runDue(NOW);
    expect(definitions.triggerRuns).toHaveBeenCalledTimes(1);
  });

  it('al levantarla vuelve a lanzar', async () => {
    const { definitions, service } = fakes(due);
    await service.runDue(NOW);
    expect(definitions.triggerRuns).toHaveBeenCalledTimes(1);
  });
});

describe('SearchSchedulerService', () => {
  it('solo pide búsquedas activas, con SCHEDULED y vencidas', async () => {
    const { prisma, service } = fakes([]);
    await service.runDue(NOW);
    expect(prisma.searchDefinition.findMany).toHaveBeenCalledWith({
      where: { active: true, triggers: { has: 'SCHEDULED' }, nextRunAt: { lte: NOW } },
      select: { id: true, frequency: true, nextRunAt: true },
    });
  });

  it('reclama la búsqueda (nextRunAt optimista) y la lanza con el activador SCHEDULED', async () => {
    const def = { id: 'd1', frequency: 'DAILY' as const, nextRunAt: NOW };
    const { prisma, definitions, service } = fakes([def]);
    await service.runDue(NOW);
    expect(prisma.searchDefinition.updateMany).toHaveBeenCalledWith({
      where: { id: 'd1', nextRunAt: NOW },
      data: { nextRunAt: computeNextRunAt('DAILY', NOW) },
    });
    expect(definitions.triggerRuns).toHaveBeenCalledWith('d1', 'system', 'SCHEDULED');
  });

  it('no lanza si otro worker ya la reclamó (doble disparo)', async () => {
    const def = { id: 'd1', frequency: 'DAILY' as const, nextRunAt: NOW };
    const { definitions, service } = fakes([def], [0]);
    await service.runDue(NOW);
    expect(definitions.triggerRuns).not.toHaveBeenCalled();
  });

  it('un fallo en una búsqueda no frena a las demás', async () => {
    const defs = [
      { id: 'd1', frequency: 'DAILY' as const, nextRunAt: NOW },
      { id: 'd2', frequency: 'DAILY' as const, nextRunAt: NOW },
    ];
    const { definitions, service } = fakes(defs);
    definitions.triggerRuns.mockRejectedValueOnce(new Error('fuente caída'));
    await service.runDue(NOW);
    expect(definitions.triggerRuns).toHaveBeenCalledTimes(2);
  });
});
