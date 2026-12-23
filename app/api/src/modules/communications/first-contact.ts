import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../core/prisma/prisma.service.js';

// Lo que cuenta como «ya salió un correo»: envío del backend (SENT) o
// autorización consumida del MCP (SEND_ATTEMPT con via MCP y approvalId).
export const DELIVERED = [
  { type: 'SENT' as const },
  { type: 'SEND_ATTEMPT' as const, approvalId: { not: null }, detail: { path: ['via'], equals: 'MCP' } },
  // Reserva de un envío backend en curso (o de resultado desconocido): ya cuenta
  // para los límites aunque Gmail aún no haya respondido (B1-S3).
  { type: 'SEND_ATTEMPT' as const, detail: { path: ['reserved'], equals: true } },
];

// «Primer contacto» = ni respuesta en un hilo existente ni seguimiento
// programado. Con el modelo actual:
//  - hilo: ya hay mensajes (MailMessage) con ese email, o ya salió un
//    correo suyo (de este u otro borrador; envío backend o MCP) aunque Gmail no se haya sincronizado;
//  - un seguimiento programado es siempre a alguien que ya recibió un correo
//    (lo cubre el punto anterior). FollowUpAction cuelga de la candidatura,
//    no del destinatario: casar por objetivo dejaría sin límites a un
//    destinatario nuevo de la misma empresa u oferta (DEC-092).
// Lo usan la guardia de envío y los borradores (línea de baja, AC8): una sola definición.
export async function isFirstContact(db: Prisma.TransactionClient | PrismaService, recipientEmail: string): Promise<boolean> {
  const thread = await db.mailMessage.count({ where: { contact: { email: recipientEmail } } });
  if (thread > 0) return false;
  const prior = await db.communicationEvent.count({
    where: {
      OR: DELIVERED,
      draft: { recipientChannel: { value: { equals: recipientEmail, mode: 'insensitive' } } },
    },
  });
  return prior === 0;
}
