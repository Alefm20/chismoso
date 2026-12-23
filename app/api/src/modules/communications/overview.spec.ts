import { describe, expect, it } from 'vitest';
import { deliveryOf, overviewItem, type OverviewDraftRow } from './overview.js';

const at = new Date('2026-12-15T10:00:00Z');
const row = (over: Partial<OverviewDraftRow> = {}): OverviewDraftRow => ({
  id: 'd1',
  targetType: 'COMPANY_TARGET',
  subject: 'Hola',
  status: 'APPROVED',
  version: 1,
  createdAt: at,
  companyTargetId: 'ct1',
  jobOpportunityId: null,
  recipientChannel: { value: 'a@acme.com' },
  companyTarget: { company: { name: 'Acme' } },
  jobOpportunity: null,
  events: [],
  queuedSend: null,
  ...over,
});

describe('deliveryOf', () => {
  it('SENT manda sobre la cola', () => {
    expect(deliveryOf(row({ events: [{ type: 'SENT', occurredAt: at }], queuedSend: { status: 'CANCELLED', notBefore: at } }))).toEqual({ delivery: 'SENT', at });
  });
  it('sin SENT, el estado de la cola', () => {
    expect(deliveryOf(row({ queuedSend: { status: 'QUEUED', notBefore: at } }))).toEqual({ delivery: 'QUEUED', at });
    expect(deliveryOf(row({ queuedSend: { status: 'UNKNOWN_OUTCOME', notBefore: at } })).delivery).toBe('UNKNOWN_OUTCOME');
    expect(deliveryOf(row({ queuedSend: { status: 'CANCELLED', notBefore: at } })).delivery).toBe('CANCELLED');
  });
  it('sin evento ni cola: NOT_SENT (p. ej. pendiente de aprobar)', () => {
    expect(deliveryOf(row({ status: 'PENDING_APPROVAL' })).delivery).toBe('NOT_SENT');
  });
});

describe('overviewItem', () => {
  it('prospecto: empresa, destinatario y asunto; nunca el cuerpo', () => {
    const item = overviewItem(row());
    expect(item).toMatchObject({ draftId: 'd1', kind: 'prospect', company: 'Acme', to: 'a@acme.com', subject: 'Hola', delivery: 'NOT_SENT' });
    expect(item).not.toHaveProperty('body');
  });
  it('candidatura: empresa y puesto de la oferta', () => {
    const item = overviewItem(row({ targetType: 'JOB_OPPORTUNITY', companyTarget: null, companyTargetId: null, jobOpportunityId: 'j1', jobOpportunity: { title: 'Backend', company: { name: 'Beta' } } }));
    expect(item).toMatchObject({ kind: 'application', company: 'Beta', jobTitle: 'Backend' });
  });
});
