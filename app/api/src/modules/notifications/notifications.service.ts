import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { NotificationKind, NotificationSeverity } from '../../generated/prisma/client.js';

export interface NotifyInput {
  kind: NotificationKind;
  severity?: NotificationSeverity;
  title: string;
  body?: string;
  link?: string;
  entityType?: string;
  entityId?: string;
  // Misma clave → un solo aviso (p. ej. `budget:2026-11-27`).
  dedupeKey?: string;
}

// REQ-060 / DEC-087: centro de notificaciones del dashboard.
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // Best-effort: un fallo al notificar nunca rompe la acción que lo origina.
  async notify(input: NotifyInput) {
    try {
      return await this.prisma.notification.create({ data: input });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') return null; // dedupeKey ya usada
      this.logger.error(`notify ${input.kind}: ${(err as Error).message}`);
      return null;
    }
  }

  async list(opts: { unreadOnly?: boolean; limit?: number } = {}) {
    return this.prisma.notification.findMany({
      where: opts.unreadOnly ? { readAt: null } : undefined,
      orderBy: { createdAt: 'desc' },
      take: Math.min(opts.limit ?? 50, 200),
    });
  }

  async unreadCount() {
    return { unread: await this.prisma.notification.count({ where: { readAt: null } }) };
  }

  async markRead(id: string, client: ClientName) {
    await this.assertWeb(client, id);
    const { count } = await this.prisma.notification.updateMany({
      where: { id, readAt: null },
      data: { readAt: new Date() },
    });
    if (count === 0 && !(await this.prisma.notification.findUnique({ where: { id } }))) {
      throw new NotFoundException('notification not found');
    }
    if (count > 0) {
      await this.audit.record({ actorType: 'PERSON', actorId: client, action: 'notification.read', entityType: 'Notification', entityId: id });
    }
    return { ok: true };
  }

  async markAllRead(client: ClientName) {
    await this.assertWeb(client, 'all');
    const { count } = await this.prisma.notification.updateMany({
      where: { readAt: null },
      data: { readAt: new Date() },
    });
    if (count > 0) {
      await this.audit.record({
        actorType: 'PERSON',
        actorId: client,
        action: 'notification.read_all',
        entityType: 'Notification',
        entityId: 'all',
        after: { marked: count },
      });
    }
    return { marked: count };
  }

  private async assertWeb(client: ClientName, entityId: string) {
    if (client === 'web') return;
    await this.audit.record({ actorType: 'AGENT', actorId: client, action: 'notification.read_denied', entityType: 'Notification', entityId });
    throw new ForbiddenException('only the person reads notifications');
  }
}
