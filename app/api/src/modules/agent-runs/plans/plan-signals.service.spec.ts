import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanSignals, type ListenClient } from './plan-signals.service.js';
import { PlanProcesses } from './plan-processes.js';
import { PlanOrchestratorWorker } from '../orchestrator/plan-orchestrator.worker.js';

// Bus en memoria que imita a Postgres: lo que se notifica llega a cada cliente que escucha.
function fakeBus() {
  const clients = new Set<FakeClient>();
  class FakeClient extends EventEmitter implements ListenClient {
    channels = new Set<string>();
    failConnect = false;
    async connect() {
      if (this.failConnect) throw new Error('ECONNREFUSED');
      clients.add(this);
    }
    async query(sql: string) {
      this.channels.add(sql.replace('LISTEN ', ''));
    }
    async end() {
      clients.delete(this);
    }
  }
  const made: FakeClient[] = [];
  const prisma = {
    $executeRaw: vi.fn(async (_s: TemplateStringsArray, channel: string, payload: string) => {
      for (const c of clients) if (c.channels.has(channel)) c.emit('notification', { channel, payload });
      return 1;
    }),
  };
  const factory = () => {
    const c = new FakeClient();
    made.push(c);
    return c;
  };
  return { prisma, factory, made, clients };
}

const config = { getOrThrow: () => 'postgres://x' };
const open: PlanSignals[] = [];
const signals = (bus: ReturnType<typeof fakeBus>) => {
  const s = new PlanSignals(bus.prisma as never, config as never, bus.factory);
  open.push(s);
  return s;
};

beforeEach(() => void vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const s of open.splice(0)) await s.onModuleDestroy();
});

describe('PlanSignals', () => {
  it('entrega a quien escucha lo que otro proceso notifica', async () => {
    const bus = fakeBus();
    const api = signals(bus);
    const worker = signals(bus);
    const got: string[] = [];
    worker.listen('plan_cancel', (p) => got.push(p));
    await worker.ready();
    await api.notify('plan_cancel', 'plan-1');
    expect(got).toEqual(['plan-1']);
  });

  it('notify nunca lanza aunque falle la BD', async () => {
    const bus = fakeBus();
    bus.prisma.$executeRaw.mockRejectedValueOnce(new Error('down'));
    await expect(signals(bus).notify('plan_cancel', 'x')).resolves.toBeUndefined();
  });

  it('reconecta si la conexión de escucha se cae', async () => {
    vi.useFakeTimers();
    const bus = fakeBus();
    const worker = signals(bus);
    const got: string[] = [];
    worker.listen('plan_cancel', (p) => got.push(p));
    await worker.ready();
    bus.made[0].emit('error', new Error('reset'));
    await vi.advanceTimersByTimeAsync(2100);
    await worker.ready();
    expect(bus.made).toHaveLength(2);
    await signals(bus).notify('plan_cancel', 'plan-2');
    expect(got).toEqual(['plan-2']);
  });
});

describe('RISK-024: cancelar aborta al instante los claude del worker', () => {
  it('la señal plan_cancel aborta los pasos y el coordinador del plan, y solo de ese plan', async () => {
    const bus = fakeBus();
    const processes = new PlanProcesses();
    const step = new AbortController();
    const other = new AbortController();
    const coord = new AbortController();
    processes.register('t1', 'plan-1', 'step-a', step);
    processes.register('t1', 'plan-2', 'step-b', other);
    processes.registerCoordinator('t1', 'plan-1', coord);
    const workerSignals = signals(bus);
    const orchestrator = { recover: vi.fn(async () => undefined) };
    await new PlanOrchestratorWorker(orchestrator as never, processes, workerSignals).onApplicationBootstrap();
    await workerSignals.ready();

    await signals(bus).notify('plan_cancel', 'plan-1');

    expect(step.signal.aborted).toBe(true);
    expect(coord.signal.aborted).toBe(true);
    expect(other.signal.aborted).toBe(false);
  });
});

describe('parada de emergencia', () => {
  it('aborta los pasos y coordinadores de su empresa, y de ninguna otra', () => {
    const processes = new PlanProcesses();
    const [step, coord, foreign] = [new AbortController(), new AbortController(), new AbortController()];
    processes.register('t1', 'plan-1', 'step-a', step);
    processes.registerCoordinator('t1', 'plan-2', coord);
    processes.register('t2', 'plan-3', 'step-c', foreign);
    processes.abortTenant('t1');
    expect([step.signal.reason, coord.signal.reason, foreign.signal.aborted]).toEqual(['kill_switch', 'kill_switch', false]);
  });
});

describe('PlanEventsService entre procesos', () => {
  it('lo que emite el worker llega a la API una vez, sin eco en el emisor', async () => {
    const { PlanEventsService } = await import('./plan-events.service.js');
    const bus = fakeBus();
    const worker = new PlanEventsService(signals(bus));
    const api = new PlanEventsService(signals(bus));
    worker.onModuleInit();
    api.onModuleInit();
    await Promise.all(open.map((s) => s.ready()));
    const atApi: unknown[] = [];
    const atWorker: unknown[] = [];
    api.events$.subscribe((e) => atApi.push(e));
    worker.events$.subscribe((e) => atWorker.push(e));
    worker.emit({ tenantId: 't1', userId: 'u1', planId: 'p1', stepOrder: 1, type: 'step.action', status: 'RUNNING', action: 'search_jobs' });
    await new Promise((r) => setImmediate(r));
    expect(atApi).toEqual([{ tenantId: 't1', userId: 'u1', planId: 'p1', stepOrder: 1, type: 'step.action', status: 'RUNNING', action: 'search_jobs' }]);
    expect(atWorker).toHaveLength(1);
  });
});
