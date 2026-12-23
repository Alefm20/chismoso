import { Logger } from '@nestjs/common';
import type { TenantDb } from '../../core/prisma/tenant-db.js';
import type { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import type { DailyStatsService } from './daily-stats.service.js';
import { DailyStatsWorker } from './daily-stats.worker.js';

describe('cálculo de cada madrugada', () => {
  const setup = (over: { fails?: string; paused?: string; done?: string } = {}) => {
    const rebuilt: string[] = [];
    const stats = {
      isUpToDate: async (t: string) => t === over.done,
      rebuild: async (t: string) => {
        if (t === over.fails) throw new Error('fallo');
        rebuilt.push(t);
      },
    } as unknown as DailyStatsService;
    const db = { activeTenantIds: async () => ['a', 'b', 'c'] } as unknown as TenantDb;
    const system = { pausedByKillSwitch: async (t: string) => t === over.paused } as unknown as SystemSettingsService;
    return { rebuilt, worker: new DailyStatsWorker(stats, db, system) };
  };

  it('el fallo de una empresa no detiene a las demás, y la parada de emergencia se respeta', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { rebuilt, worker } = setup({ fails: 'a', paused: 'b' });
    await worker.tick();
    expect(rebuilt).toEqual(['c']);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it('al arrancar solo rehace las empresas sin el día de ayer; de madrugada, todas', async () => {
    const { rebuilt, worker } = setup({ done: 'a' });
    await worker.tick(new Date(), true);
    expect(rebuilt).toEqual(['b', 'c']);
    await worker.tick();
    expect(rebuilt).toEqual(['b', 'c', 'a', 'b', 'c']);
  });

  it('al cerrar no empieza otra', async () => {
    const { rebuilt, worker } = setup();
    await worker.onModuleDestroy();
    await worker.tick();
    expect(rebuilt).toEqual([]);
  });
});
