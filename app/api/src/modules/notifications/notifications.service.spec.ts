import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { NotificationsService } from './notifications.service.js';

function fakes(createImpl?: () => Promise<unknown>) {
  const prisma = {
    notification: {
      create: vi.fn().mockImplementation(createImpl ?? ((a: { data: unknown }) => Promise.resolve({ id: 'n1', ...(a.data as object) }))),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(4),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  return { prisma, audit, service: new NotificationsService(prisma as never, audit as never) };
}

describe('NotificationsService', () => {
  it('crea la notificación', async () => {
    const { service } = fakes();
    const n = await service.notify({ kind: 'RUN_FAILED', title: 'Falló' });
    expect(n).toMatchObject({ kind: 'RUN_FAILED' });
  });

  it('dedupeKey repetida no duplica ni lanza', async () => {
    const { service } = fakes(() => Promise.reject(Object.assign(new Error('dup'), { code: 'P2002' })));
    await expect(service.notify({ kind: 'BUDGET_EXHAUSTED', title: 'x', dedupeKey: 'budget:2026-11-27' })).resolves.toBeNull();
  });

  it('un fallo de base de datos no rompe a quien notifica', async () => {
    const { service } = fakes(() => Promise.reject(new Error('db down')));
    await expect(service.notify({ kind: 'RUN_FAILED', title: 'x' })).resolves.toBeNull();
  });

  it('lista no leídas con tope de 200', async () => {
    const { service, prisma } = fakes();
    await service.list({ unreadOnly: true, limit: 9999 });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { readAt: null }, take: 200 }));
  });

  it('cuenta las no leídas', async () => {
    expect(await fakes().service.unreadCount()).toEqual({ unread: 4 });
  });

  it('solo web marca como leídas; id inexistente da 404', async () => {
    const { service, prisma } = fakes();
    await expect(service.markRead('n1', 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.markAllRead('plugin')).rejects.toBeInstanceOf(ForbiddenException);
    prisma.notification.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.markRead('missing', 'web')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('marcar leídas queda auditado; el intento del plugin también', async () => {
    const { service, audit } = fakes();
    await service.markRead('n1', 'web');
    await service.markAllRead('web');
    await expect(service.markRead('n1', 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'notification.read', entityId: 'n1' }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'notification.read_all' }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'notification.read_denied', actorType: 'AGENT' }));
  });
});
