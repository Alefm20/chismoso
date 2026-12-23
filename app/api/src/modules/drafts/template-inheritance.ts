import type { PrismaService } from '../../core/prisma/prisma.service.js';
import { isEmailTemplateKey, type EmailTemplateKey } from '../email-templates/index.js';

// B2-S7: los seguimientos y agradecimientos reutilizan la plantilla de la PRIMERA candidatura
// que salió a esa empresa (la persona ya la vio y aprobó); así el hilo se ve coherente.
// Sin correo enviado con plantilla a esa empresa: null (todo sigue como antes).
export async function inheritedTemplateKey(prisma: Pick<PrismaService, 'communicationEvent'>, companyId: string): Promise<EmailTemplateKey | null> {
  // «Primera» = el envío más antiguo (no la fecha de creación del borrador) de una candidatura (con oferta) con plantilla.
  const first = await prisma.communicationEvent.findFirst({
    where: {
      type: 'SENT',
      draft: { templateKey: { not: null }, jobOpportunityId: { not: null }, recipientChannel: { companyId } },
    },
    orderBy: { occurredAt: 'asc' },
    select: { draft: { select: { templateKey: true } } },
  });
  const key = first?.draft.templateKey;
  return isEmailTemplateKey(key) ? key : null;
}
