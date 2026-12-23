import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../core/prisma/prisma.service.js';

// Clave fija del candado de envíos (pg_advisory_xact_lock). Una sola: los
// envíos se serializan para que «contar límites -> consumir -> registrar» sea
// atómico entre procesos (API y worker) y dos envíos simultáneos no superen
// los límites (B1-S3, pendiente de S2).
export const SEND_LOCK_KEY = 904_117_001;

// Un envío incluye la llamada a Gmail dentro de la transacción: margen amplio.
const TX_OPTIONS = { maxWait: 30_000, timeout: 90_000 };

export async function withSendLock<T>(
  prisma: Pick<PrismaService, '$transaction'>,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SEND_LOCK_KEY}::bigint)`;
    return fn(tx);
  }, TX_OPTIONS);
}
