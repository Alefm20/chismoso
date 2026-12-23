import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../core/prisma/prisma.service.js';
import { DELIVERED } from '../communications/first-contact.js';

type Db = Prisma.TransactionClient | PrismaService;

// S4 · Como B2 S12: a un mismo contacto de un mismo prospecto se le escribe UNA vez por esta vía.
// Bloquea si ya hay un envío hecho / en curso / de resultado desconocido (DELIVERED) o en cola.
export async function blockingOutreachSend(db: Db, companyTargetId: string, recipientChannelId: string) {
  const draft = { companyTargetId, recipientChannelId };
  const queued = await db.queuedSend.findFirst({ where: { status: { in: ['QUEUED', 'SENT', 'UNKNOWN_OUTCOME'] }, draft } });
  if (queued) return { kind: 'queued' as const, draftId: queued.draftId };
  const event = await db.communicationEvent.findFirst({ where: { OR: DELIVERED, draft } });
  return event ? { kind: 'sent' as const, draftId: event.draftId } : null;
}

/** Una sola línea, sin saltos: los datos externos no pueden fingir líneas «Para»/«Asunto». */
export const oneLine = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
