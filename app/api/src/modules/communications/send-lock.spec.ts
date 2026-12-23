import { describe, expect, it, vi } from 'vitest';
import { SEND_LOCK_KEY, withSendLock } from './send-lock.js';

describe('withSendLock', () => {
  it('toma pg_advisory_xact_lock con la clave fija antes de ejecutar y devuelve el resultado', async () => {
    const order: string[] = [];
    const tx = {
      $executeRaw: vi.fn().mockImplementation((strings: TemplateStringsArray, key: number) => {
        order.push(`lock:${strings.join('?')}:${key}`);
        return Promise.resolve([]);
      }),
    };
    const prisma = { $transaction: vi.fn().mockImplementation((fn: (t: unknown) => Promise<unknown>) => fn(tx)) };
    const out = await withSendLock(prisma as never, async () => {
      order.push('fn');
      return 42;
    });
    expect(out).toBe(42);
    expect(order[0]).toContain('pg_advisory_xact_lock');
    expect(order[0]).toContain(String(SEND_LOCK_KEY));
    expect(order[1]).toBe('fn');
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({ timeout: expect.any(Number) });
  });
});
