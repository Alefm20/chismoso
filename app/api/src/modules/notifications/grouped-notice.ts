// Avisos que se repiten (un canal que vuelve a romperse, otro cambio del mismo precio):
// mientras nadie lo haya leído, el aviso es el mismo, con lo último que pasó y cuántas
// veces. Leído por alguien, la siguiente vez es uno nuevo: la app no puede quitar una
// marca de lectura, y actualizar el viejo lo dejaría como ya visto.
import { randomUUID } from 'node:crypto';
import type { Who } from '../../core/context/identity.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import type { NotifyInput } from './notifications.service.js';

const GROUP_DAYS = 7;

export type GroupedNotice = Omit<NotifyInput, 'dedupeKey'> & {
  /** Lo que se repite, p. ej. `price:<producto>`. Sin `%` ni `_`. */
  groupKey: string;
};

/** Va en la transacción de lo que cuenta: si no se guarda, tampoco avisa. */
export async function raiseNotice(tx: TenantTx, who: Who, { groupKey, ...input }: GroupedNotice, now = new Date()) {
  const { tenantId, userId } = who;
  // Dos a la vez no abren dos avisos.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${tenantId}:${userId ?? ''}:${groupKey}`}, 0))`;
  const open = await tx.notification.findFirst({
    where: {
      tenantId, userId, dedupeKey: { startsWith: `${groupKey}#` }, readAt: null, reads: { none: {} },
      createdAt: { gte: new Date(now.getTime() - GROUP_DAYS * 86_400_000) },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (open) return tx.notification.update({ where: { id: open.id }, data: { ...input, count: { increment: 1 }, lastAt: now } });
  return tx.notification.create({ data: { ...input, tenantId, userId, dedupeKey: `${groupKey}#${randomUUID()}`, lastAt: now } });
}
