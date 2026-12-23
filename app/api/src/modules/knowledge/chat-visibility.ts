import type { Prisma } from '../../generated/prisma/client.js';
import type { KnowledgeStatus } from '../../generated/prisma/enums.js';

/** Aún sin decidir por nadie. */
export const TENTATIVE: KnowledgeStatus[] = ['INFERRED', 'PENDING'];

/**
 * Lo que puede entrar en el chat de esta persona: lo que un asistente propuso recordar
 * solo entra en el de quien lo originó hasta que alguien con permiso lo confirme. En la
 * pantalla del cerebro sí se ve, para poder decidirlo.
 */
export const visibleInChatOf = (userId: string | null): Prisma.KnowledgeNodeWhereInput => ({
  OR: [{ status: { notIn: TENTATIVE } }, { origin: { not: 'AGENT' } }, ...(userId ? [{ userId }] : [])],
});
