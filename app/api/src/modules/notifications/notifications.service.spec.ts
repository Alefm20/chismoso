import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { fakeTenantDb, viewer, WHO } from '../../core/prisma/fake-tenant-db.js';
import { audience } from './notice-audience.js';
import { NotificationsService } from './notifications.service.js';

function fakes(createImpl?: () => Promise<unknown>) {
  const prisma = {
    notification: {
      createManyAndReturn: vi.fn().mockImplementation(createImpl ?? ((a: { data: object[] }) => Promise.resolve(a.data.map((d) => ({ id: 'n1', ...d }))))),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({ id: 'n1', readAt: null }),
      count: vi.fn().mockResolvedValue(4),
    },
    notificationRead: { createMany: vi.fn().mockImplementation(({ data }: { data: unknown[] }) => Promise.resolve({ count: data.length })) },
  };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  return { prisma, audit, service: new NotificationsService(fakeTenantDb(prisma), audit as never) };
}
const ME = viewer('avisos.ver', 'ofertas.ver');
const mine = { AND: [{ OR: [{ userId: WHO.userId }, { userId: null }] }, audience(ME.permissions)] };

describe('NotificationsService', () => {
  it('avisa a la persona o, sin persona, a toda la empresa', async () => {
    const { service } = fakes();
    expect(await service.notify(WHO, { kind: 'RUN_FAILED', title: 'Falló' })).toMatchObject({ kind: 'RUN_FAILED', userId: WHO.userId });
    expect(await service.notify({ ...WHO, userId: null }, { kind: 'RUN_FAILED', title: 'Falló' })).toMatchObject({ userId: null });
  });

  it('dedupeKey repetida no duplica ni provoca un error en la base', async () => {
    const { service, prisma } = fakes(() => Promise.resolve([]));
    await expect(service.notify(WHO, { kind: 'BUDGET_EXHAUSTED', title: 'x', dedupeKey: 'budget:2026-11-27' })).resolves.toBeNull();
    expect(prisma.notification.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });

  it('un fallo de base de datos no rompe a quien notifica', async () => {
    const { service } = fakes(() => Promise.reject(new Error('db down')));
    await expect(service.notify(WHO, { kind: 'RUN_FAILED', title: 'x' })).resolves.toBeNull();
  });

  it('lista las no leídas por la persona, con tope de 200', async () => {
    const { service, prisma } = fakes();
    await service.list(ME, { unreadOnly: true, limit: 9999 });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ...mine, readAt: null, reads: { none: { userId: WHO.userId } } }, take: 200 }),
    );
  });

  it('readAt es la lectura de quien pregunta y no se exponen las marcas', async () => {
    const { service, prisma } = fakes();
    const readAt = new Date();
    prisma.notification.findMany.mockResolvedValue([{ id: 'n1', createdAt: new Date(1), lastAt: new Date(3), readAt: null, reads: [{ readAt }] }, { id: 'n2', createdAt: new Date(2), lastAt: null, readAt: null, reads: [] }]);
    const rows = await service.list(ME);
    // Sin repetidos, y arriba el que se acaba de repetir aunque sea más antiguo.
    expect(rows.map((n) => [n.id, n.readAt])).toEqual([['n1', readAt], ['n2', null]]);
    expect(rows[0]).not.toHaveProperty('reads');
  });

  it('cuenta las no leídas', async () => {
    expect(await fakes().service.unreadCount(ME)).toEqual({ unread: 4 });
  });

  it('marcar es solo añadir la lectura de la persona', async () => {
    const { service, prisma } = fakes();
    prisma.notification.findMany.mockResolvedValue([{ id: 'n1' }, { id: 'n2' }]);
    await service.markRead(ME, 'n1', 'web');
    expect(prisma.notificationRead.createMany).toHaveBeenCalledWith({ data: [{ notificationId: 'n1', ...WHO }], skipDuplicates: true });
    expect(await service.markAllRead(ME, 'web')).toEqual({ marked: 2 });
  });

  it('solo web marca como leídas; un aviso que no ve da 404', async () => {
    const { service, prisma } = fakes();
    await expect(service.markRead(ME, 'n1', 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.markAllRead(ME, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    prisma.notification.findFirst.mockResolvedValueOnce(null);
    await expect(service.markRead(ME, 'missing', 'web')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.notificationRead.createMany).not.toHaveBeenCalled();
  });

  it('marcar leídas queda auditado; el intento del plugin también', async () => {
    const { service, audit, prisma } = fakes();
    prisma.notification.findMany.mockResolvedValue([{ id: 'n1' }]);
    await service.markRead(ME, 'n1', 'web');
    await service.markAllRead(ME, 'web');
    await expect(service.markRead(ME, 'n1', 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'notification.read', entityId: 'n1', ...WHO }), expect.anything());
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'notification.read_all' }), expect.anything());
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'notification.read_denied', actorType: 'AGENT' }));
  });
});
