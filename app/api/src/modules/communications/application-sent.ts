import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../core/prisma/prisma.service.js';
import { ARTIFACT_REF_PREFIX } from './draft-snapshot.service.js';
import { DELIVERED } from './first-contact.js';

type Db = Prisma.TransactionClient | PrismaService;
export interface ApplicationDraftLike {
  id: string;
  attachments: string[];
  jobOpportunityId?: string | null;
  previousVersionId?: string | null;
}

const artifactRefs = (attachments: string[]) => attachments.filter((a) => a.startsWith(ARTIFACT_REF_PREFIX));

// B2 · S12: una candidatura por correo se envía UNA vez. Un borrador DE CANDIDATURA es el que lleva (o llevó
// en una versión anterior suya) como adjunto un artefacto (el CV) de la candidatura; los seguimientos y
// agradecimientos no lo llevan. `forceApplication`: el llamador ya sabe que es de candidatura (acción
// `application_email`), con o sin adjunto.
// Devuelve el envío que lo bloquea, o null:
//  - intento EMAIL en SENT de esa candidatura (de otro borrador), o
//  - CommunicationEvent SENT / reserva en curso o de resultado desconocido (DELIVERED) de OTRO borrador de
//    candidatura de la misma candidatura. Esto último cierra la carrera: la reserva se crea bajo el candado
//    de envíos, antes de que se registre el intento.
export async function blockingApplicationSend(db: Db, draft: ApplicationDraftLike, opts: { forceApplication?: boolean } = {}) {
  const chain: string[] = [draft.id];
  let refs = artifactRefs(draft.attachments);
  let jobOpportunityId = draft.jobOpportunityId ?? null;
  for (let prevId = draft.previousVersionId; prevId && chain.length < 50; ) {
    const prev = await db.outreachDraft.findUnique({ where: { id: prevId } });
    if (!prev) break;
    chain.push(prev.id);
    refs = [...refs, ...artifactRefs(prev.attachments)];
    jobOpportunityId ??= prev.jobOpportunityId;
    prevId = prev.previousVersionId;
  }
  if (refs.length === 0 && !(opts.forceApplication && jobOpportunityId)) return null;
  const artifactIds = refs.map((a) => a.slice(ARTIFACT_REF_PREFIX.length));
  const applicationWhere: Prisma.ApplicationWhereInput = {
    OR: [...(artifactIds.length ? [{ artifacts: { some: { id: { in: artifactIds } } } }] : []), ...(jobOpportunityId ? [{ jobOpportunityId }] : [])],
  };

  const attempt = await db.submissionAttempt.findFirst({
    where: { channel: 'EMAIL', status: 'SENT', application: applicationWhere, OR: [{ outreachDraftId: null }, { outreachDraftId: { notIn: chain } }] },
    orderBy: { createdAt: 'desc' },
  });
  if (attempt) return { kind: 'attempt' as const, sentAt: attempt.updatedAt, draftId: attempt.outreachDraftId };

  const application = await db.application.findFirst({ where: applicationWhere, include: { artifacts: { select: { id: true } } } });
  const appRefs = (application?.artifacts ?? []).map((a) => `${ARTIFACT_REF_PREFIX}${a.id}`);
  if (appRefs.length === 0) return null;
  const event = await db.communicationEvent.findFirst({
    where: { OR: DELIVERED, draftId: { notIn: chain }, draft: { attachments: { hasSome: appRefs } } },
    orderBy: { occurredAt: 'desc' },
  });
  return event ? { kind: 'event' as const, sentAt: event.occurredAt, draftId: event.draftId } : null;
}
