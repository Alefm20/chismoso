import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Who } from '../../core/context/identity.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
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
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  /**
   * Avisa a `who.userId` o, si es null, a toda la empresa. Best-effort: un fallo al
   * notificar nunca rompe la acción que lo origina. Con una dedupeKey ya usada no hace
   * nada (sin provocar un error, que anularía la transacción de una ruta auditada).
   */
  async notify(who: Who, input: NotifyInput) {
    try {
      const [row] = await this.db.run(who.tenantId, (tx) =>
        tx.notification.createManyAndReturn({ data: [{ ...input, userId: who.userId }], skipDuplicates: true }),
      );
      return row ?? null;
    } catch (err) {
      this.logger.error(`notify ${input.kind}: ${(err as Error).message}`);
      return null;
    }
  }

  /** Los de la persona y los de toda su empresa; `readAt` es cuándo los leyó ella. */
  async list(who: Reader, opts: { unreadOnly?: boolean; limit?: number } = {}) {
    const rows = await this.db.run(who.tenantId, (tx) =>
      tx.notification.findMany({
        where: opts.unreadOnly ? unread(who) : visible(who),
        orderBy: { createdAt: 'desc' },
        take: Math.min(opts.limit ?? 50, 200),
        include: { reads: { where: { userId: who.userId }, select: { readAt: true } } },
      }),
    );
    return rows.map(({ reads, ...n }) => ({ ...n, readAt: reads[0]?.readAt ?? n.readAt }));
  }

  async unreadCount(who: Reader) {
    return { unread: await this.db.run(who.tenantId, (tx) => tx.notification.count({ where: unread(who) })) };
  }

  async markRead(who: Reader, id: string, client: ClientName) {
    await this.assertWeb(who, client, id);
    await this.db.run(who.tenantId, async (tx) => {
      const found = await tx.notification.findFirst({ where: { id, ...visible(who) }, select: { id: true, readAt: true } });
      if (!found) throw new NotFoundException('aviso no encontrado');
      if (found.readAt) return;
      // La app solo puede leer y añadir en notification_read: nada de upsert.
      const { count } = await tx.notificationRead.createMany({ data: [{ notificationId: id, ...ids(who) }], skipDuplicates: true });
      if (count > 0) {
        await this.audit.record({ ...ids(who), actorType: 'PERSON', actorId: who.userId, action: 'notification.read', entityType: 'Notification', entityId: id }, tx);
      }
    });
    return { ok: true };
  }

  async markAllRead(who: Reader, client: ClientName) {
    await this.assertWeb(who, client, 'all');
    return this.db.run(who.tenantId, async (tx) => {
      const pending = await tx.notification.findMany({ where: unread(who), select: { id: true } });
      if (pending.length === 0) return { marked: 0 };
      const { count } = await tx.notificationRead.createMany({
        data: pending.map((n) => ({ notificationId: n.id, ...ids(who) })),
        skipDuplicates: true,
      });
      if (count > 0) {
        await this.audit.record({
          ...ids(who),
          actorType: 'PERSON',
          actorId: who.userId,
          action: 'notification.read_all',
          entityType: 'Notification',
          entityId: 'all',
          after: { marked: count },
        }, tx);
      }
      return { marked: count };
    });
  }

  private async assertWeb(who: Reader, client: ClientName, entityId: string) {
    if (client === 'web') return;
    await this.audit.record({ ...ids(who), actorType: 'AGENT', actorId: client, action: 'notification.read_denied', entityType: 'Notification', entityId });
    throw new ForbiddenException('solo la persona, desde la web, marca sus avisos como leídos');
  }
}

type Reader = Who & { userId: string };
const ids = (who: Reader) => ({ tenantId: who.tenantId, userId: who.userId });
const visible = (who: Reader) => ({ OR: [{ userId: who.userId }, { userId: null }] });
// `readAt` del aviso: marcas anteriores a que cada persona tuviera la suya.
const unread = (who: Reader) => ({ ...visible(who), readAt: null, reads: { none: { userId: who.userId } } });
