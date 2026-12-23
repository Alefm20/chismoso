import type { Prisma, PrismaClient } from '../../src/generated/prisma/client.js';

/**
 * Limpieza de auditoría en tests. audit_event es solo-añadir (trigger): se
 * borra con session_replication_role = replica, que solo puede fijar el dueño.
 */
export async function purgeAudit(prisma: PrismaClient, where: Prisma.AuditEventWhereInput = {}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
    await tx.auditEvent.deleteMany({ where });
  });
}
