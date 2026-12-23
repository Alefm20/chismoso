// Vista de solo lectura de los correos para el asistente (list_communications): una fila por
// borrador vigente con su estado de envío real. El estado del borrador (DRAFT…APPROVED) no dice
// si salió: eso lo dicen el evento SENT y la fila de la cola.

export type Delivery = 'SENT' | 'QUEUED' | 'UNKNOWN_OUTCOME' | 'CANCELLED' | 'NOT_SENT';
export const DELIVERY_VALUES: readonly Delivery[] = ['SENT', 'QUEUED', 'UNKNOWN_OUTCOME', 'CANCELLED', 'NOT_SENT'];

export interface OverviewDraftRow {
  id: string;
  targetType: 'JOB_OPPORTUNITY' | 'COMPANY_TARGET';
  subject: string;
  status: string;
  version: number;
  createdAt: Date;
  companyTargetId: string | null;
  jobOpportunityId: string | null;
  recipientChannel: { value: string };
  companyTarget: { company: { name: string } } | null;
  jobOpportunity: { title: string; company: { name: string } } | null;
  events: { type: string; occurredAt: Date }[];
  queuedSend: { status: string; notBefore: Date } | null;
}

export function deliveryOf(row: Pick<OverviewDraftRow, 'events' | 'queuedSend'>): { delivery: Delivery; at: Date | null } {
  const sent = row.events.find((e) => e.type === 'SENT');
  if (sent) return { delivery: 'SENT', at: sent.occurredAt };
  const q = row.queuedSend;
  if (q?.status === 'QUEUED') return { delivery: 'QUEUED', at: q.notBefore };
  if (q?.status === 'UNKNOWN_OUTCOME') return { delivery: 'UNKNOWN_OUTCOME', at: null };
  if (q?.status === 'CANCELLED') return { delivery: 'CANCELLED', at: null };
  return { delivery: 'NOT_SENT', at: null };
}

// Sin cuerpo: el asistente ve a quién, qué asunto y en qué estado, no el texto.
export function overviewItem(row: OverviewDraftRow) {
  const { delivery, at } = deliveryOf(row);
  return {
    draftId: row.id,
    kind: row.targetType === 'COMPANY_TARGET' ? 'prospect' : 'application',
    company: row.companyTarget?.company.name ?? row.jobOpportunity?.company.name ?? null,
    companyTargetId: row.companyTargetId,
    jobOpportunityId: row.jobOpportunityId,
    jobTitle: row.jobOpportunity?.title ?? null,
    to: row.recipientChannel.value,
    subject: row.subject,
    draftStatus: row.status,
    version: row.version,
    delivery,
    deliveryAt: at,
    createdAt: row.createdAt,
  };
}
