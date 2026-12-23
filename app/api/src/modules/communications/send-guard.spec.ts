import { describe, expect, it, vi } from 'vitest';
import { normalizeValue } from '../do-not-contact/do-not-contact.schemas.js';
import { computeDraftHash } from '../drafts/draft-hash.js';
import { DEFAULT_SEND_LIMITS } from '../../core/system-settings/system-settings.schemas.js';
import { SendGuard } from './send-guard.js';
import { withUnsubscribeLine } from './unsubscribe-line.js';

const NOW = new Date('2026-11-28T15:00:00Z'); // 11:00 en America/Caracas
const DAY = 24 * 60 * 60 * 1000;

interface State {
  channelValue: string;
  approvals: { id: string; approvedHash: string; approvedRecipient: string; approvedAddress: string | null; usedAt: Date | null; expiresAt: Date }[];
  jobOpportunity: { lifecycle: string; certainty: string; lastVerifiedAt: Date } | null;
  jobOpportunityId: string | null;
  companyTargetId: string | null;
  blocked: boolean;
  threadMessages: number; // MailMessage con el destinatario (hilo existente)
  priorDelivered: number; // envíos previos (otros borradores) al mismo destinatario
  followUps: number; // FollowUpAction PENDING/DONE del mismo objetivo (no debe afectar por sí solo)
  firstContactsToday: number;
  domainEventAt: Date | null; // último primer contacto al dominio dentro de la ventana
  duplicates: number;
  account: { status: string } | null;
  consumeCount: number;
  limits: typeof DEFAULT_SEND_LIMITS;
  // Cuerpo del borrador; por defecto con la línea de baja (un primer contacto sin ella se bloquea).
  body: string;
  // Línea guardada en el borrador al crearlo (la que debe cerrar el cuerpo).
  unsubscribeLine: string | null;
  killSwitch: boolean;
  attachments: string[];
  otherApplicationEvent: boolean; // otro borrador de la misma candidatura con envío SENT/reservado/desconocido
  sentApplicationAttempt: boolean; // la candidatura del artefacto adjunto ya tiene un intento EMAIL SENT
}

function setup(over: Partial<State> = {}) {
  const channelId = 'ch-1';
  const body = over.body ?? withUnsubscribeLine('Hola', DEFAULT_SEND_LIMITS.unsubscribeLine);
  const hash = computeDraftHash({ body, recipientChannelId: channelId, attachments: [], recipientAddress: normalizeValue(over.channelValue ?? 'rrhh@acme.com', 'EMAIL') });
  const s: State = {
    channelValue: 'rrhh@acme.com',
    approvals: [{ id: 'ap-1', approvedHash: hash, approvedRecipient: channelId, approvedAddress: normalizeValue(over.channelValue ?? 'rrhh@acme.com', 'EMAIL'), usedAt: null, expiresAt: new Date(NOW.getTime() + DAY / 2) }],
    jobOpportunity: { lifecycle: 'VERIFIED_ACTIVE', certainty: 'VERIFIED_VACANCY', lastVerifiedAt: new Date(NOW.getTime() - DAY) },
    jobOpportunityId: 'job-1',
    companyTargetId: null,
    blocked: false,
    threadMessages: 0,
    priorDelivered: 0,
    followUps: 0,
    firstContactsToday: 0,
    domainEventAt: null,
    duplicates: 0,
    account: { status: 'CONNECTED' },
    consumeCount: 1,
    limits: DEFAULT_SEND_LIMITS,
    body,
    unsubscribeLine: DEFAULT_SEND_LIMITS.unsubscribeLine,
    killSwitch: false,
    attachments: [],
    sentApplicationAttempt: false,
    otherApplicationEvent: false,
    ...over,
  };
  const calls: string[] = [];
  const prisma = {
    outreachDraft: {
      findUnique: vi.fn().mockImplementation(() =>
        Promise.resolve({
          id: 'dr-1',
          body: s.body,
          unsubscribeLine: s.unsubscribeLine,
          attachments: s.attachments,
          contentHash: hash,
          recipientChannelId: channelId,
          recipientChannel: { id: channelId, type: 'EMAIL', value: s.channelValue },
          jobOpportunityId: s.jobOpportunityId,
          companyTargetId: s.companyTargetId,
          jobOpportunity: s.jobOpportunity,
          approvals: s.approvals,
        }),
      ),
    },
    mailMessage: { count: vi.fn().mockImplementation(() => (calls.push('thread'), Promise.resolve(s.threadMessages))) },
    communicationEvent: {
      count: vi.fn().mockImplementation(({ where }) => {
        if (where.draft?.contentHash !== undefined) return (calls.push('duplicate'), Promise.resolve(s.duplicates));
        if (where.occurredAt?.gte) return (calls.push('daily'), Promise.resolve(s.firstContactsToday));
        return (calls.push('prior'), Promise.resolve(s.priorDelivered));
      }),
      findFirst: vi.fn().mockImplementation(({ where }) => where?.draftId?.notIn ? Promise.resolve(s.otherApplicationEvent ? { draftId: 'dr-0', occurredAt: NOW } : null) : (calls.push('domain'), Promise.resolve(s.domainEventAt ? { occurredAt: s.domainEventAt } : null))),
    },
    submissionAttempt: { findFirst: vi.fn().mockImplementation(() => (calls.push('sentApplication'), Promise.resolve(s.sentApplicationAttempt ? { id: 'att-1', updatedAt: NOW, outreachDraftId: 'dr-0' } : null))) },
    application: { findFirst: vi.fn().mockResolvedValue({ id: 'app-1', artifacts: [{ id: 'art-1' }] }) },
    mailAccount: { findFirst: vi.fn().mockImplementation(() => (calls.push('account'), Promise.resolve(s.account))) },
    outreachApproval: { updateMany: vi.fn().mockImplementation(() => Promise.resolve({ count: s.consumeCount })) },
  };
  const dnc = { isBlocked: vi.fn().mockImplementation(() => (calls.push('dnc'), Promise.resolve(s.blocked))) };
  const settings = { get: vi.fn().mockImplementation(() => Promise.resolve({ sendLimits: s.limits, killSwitch: s.killSwitch })) };
  const guard = new SendGuard(prisma as never, dnc as never, settings as never, { build: vi.fn(async () => null) } as never);
  const check = (opts: Partial<Parameters<typeof guard.check>[0]> = {}) =>
    guard.check({ draftId: 'dr-1', now: NOW, consume: false, requireMailAccount: true, ...opts });
  return { s, prisma, dnc, guard, check, calls, hash, channelId };
}

describe('SendGuard · S12 candidatura ya enviada', () => {
  it('application_already_sent: borrador de candidatura (adjunto artefacto) de una candidatura con intento EMAIL SENT; no gasta la aprobación', async () => {
    const h = setup({ attachments: ['artifact:art-1'], sentApplicationAttempt: true });
    expect(await h.check({ consume: true })).toEqual({ ok: false, reason: 'application_already_sent' });
    expect(h.prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.submissionAttempt.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ channel: 'EMAIL', status: 'SENT', application: { OR: [{ artifacts: { some: { id: { in: ['art-1'] } } } }, { jobOpportunityId: 'job-1' }] } }) }),
    );
  });

  it('S12 carrera: otro borrador de la misma candidatura con envío SENT, en curso o de resultado desconocido bloquea sin gastar la aprobación', async () => {
    const h = setup({ attachments: ['artifact:art-1'], otherApplicationEvent: true });
    expect(await h.check({ consume: true })).toEqual({ ok: false, reason: 'application_already_sent' });
    expect(h.prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.communicationEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ draftId: { notIn: ['dr-1'] }, draft: { attachments: { hasSome: ['artifact:art-1'] } } }) }),
    );
  });

  it('un seguimiento (sin adjunto de candidatura) no se ve afectado ni consulta los intentos', async () => {
    const h = setup({ sentApplicationAttempt: true });
    expect(await h.check({ consume: true })).toMatchObject({ ok: true });
    expect(h.prisma.submissionAttempt.findFirst).not.toHaveBeenCalled();
  });
});

describe('SendGuard · razones y orden (AC12)', () => {
  it('ok cuando todo está en regla: devuelve la aprobación, el destinatario y que es primer contacto', async () => {
    const { check } = setup();
    expect(await check()).toEqual({
      ok: true,
      approvalId: 'ap-1',
      firstContact: true,
      recipientEmail: 'rrhh@acme.com',
      recipientDomain: 'acme.com',
    });
  });

  it('no_valid_approval: sin aprobación, usada o caducada', async () => {
    const used = setup();
    used.s.approvals[0].usedAt = new Date(NOW.getTime() - 1000);
    expect(await used.check()).toMatchObject({ ok: false, reason: 'no_valid_approval' });
    const expired = setup();
    expired.s.approvals[0].expiresAt = new Date(NOW.getTime() - 1000);
    expect(await expired.check()).toMatchObject({ ok: false, reason: 'no_valid_approval' });
    const none = setup({ approvals: [] });
    expect(await none.check()).toMatchObject({ ok: false, reason: 'no_valid_approval' });
  });

  it('con approvalId solo vale esa aprobación (la de verify)', async () => {
    const { check } = setup();
    expect(await check({ approvalId: 'otra' })).toMatchObject({ ok: false, reason: 'no_valid_approval' });
    expect(await check({ approvalId: 'ap-1' })).toMatchObject({ ok: true });
  });

  it('recipient_changed: la dirección del canal ya no es la aprobada (mismo id de canal) y no se gasta la aprobación', async () => {
    const h = setup();
    h.s.channelValue = 'otra@acme.com';
    expect(await h.check()).toMatchObject({ ok: false, reason: 'recipient_changed' });
    expect(h.prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
  });

  it('una aprobación sin dirección guardada (anterior a S10) no vale para enviar', async () => {
    const h = setup();
    h.s.approvals[0].approvedAddress = null;
    expect(await h.check()).toMatchObject({ ok: false, reason: 'approval_outdated' });
    expect(h.prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
  });

  it('la dirección se compara normalizada (mayúsculas y espacios no cuentan)', async () => {
    const h = setup();
    h.s.channelValue = '  RRHH@Acme.com ';
    expect(await h.check()).toMatchObject({ ok: true });
  });

  it('content_changed: la aprobación vigente es de otro hash o de otro destinatario', async () => {
    const hashMismatch = setup();
    hashMismatch.s.approvals[0].approvedHash = 'otro-hash';
    expect(await hashMismatch.check()).toMatchObject({ ok: false, reason: 'content_changed' });
    const recipient = setup();
    recipient.s.approvals[0].approvedRecipient = 'otro-canal';
    expect(await recipient.check()).toMatchObject({ ok: false, reason: 'content_changed' });
  });

  it('do_not_contact: destinatario en la lista', async () => {
    const { check, dnc } = setup({ blocked: true });
    expect(await check()).toMatchObject({ ok: false, reason: 'do_not_contact' });
    expect(dnc.isBlocked).toHaveBeenCalledWith('rrhh@acme.com');
  });

  it('rate_limited_daily: al llegar a perDay primeros contactos hoy, con retryAfter = medianoche local', async () => {
    const { check } = setup({ firstContactsToday: 20 });
    const r = await check();
    expect(r).toMatchObject({ ok: false, reason: 'rate_limited_daily' });
    // 2026-11-28 en Caracas (UTC-4) termina el 29 a las 04:00Z.
    expect((r as { retryAfter: Date }).retryAfter.toISOString()).toBe('2026-11-29T04:00:00.000Z');
    expect(await setup({ firstContactsToday: 19 }).check()).toMatchObject({ ok: true });
  });

  it('el límite diario usa el perDay configurado', async () => {
    const { check } = setup({ firstContactsToday: 3, limits: { ...DEFAULT_SEND_LIMITS, perDay: 3 } });
    expect(await check()).toMatchObject({ ok: false, reason: 'rate_limited_daily' });
  });

  it('rate_limited_domain: otro primer contacto al dominio hace menos de 3 días; retryAfter = fecha + 3 días', async () => {
    const at = new Date(NOW.getTime() - DAY);
    const { check } = setup({ domainEventAt: at });
    const r = await check();
    expect(r).toMatchObject({ ok: false, reason: 'rate_limited_domain' });
    expect((r as { retryAfter: Date }).retryAfter.getTime()).toBe(at.getTime() + 3 * DAY);
  });

  it('dominios genéricos (gmail.com, outlook.com…): el límite por dominio NO aplica entre personas distintas, el diario y la lista sí', async () => {
    const recent = new Date(NOW.getTime() - 1000);
    const g = setup({ channelValue: 'ana@gmail.com', domainEventAt: recent });
    expect(await g.check()).toMatchObject({ ok: true, firstContact: true, recipientDomain: 'gmail.com' });
    expect(g.calls).not.toContain('domain');
    expect(await setup({ channelValue: 'ana@outlook.com', firstContactsToday: 20 }).check()).toMatchObject({ reason: 'rate_limited_daily' });
    expect(await setup({ channelValue: 'ana@gmail.com', blocked: true }).check()).toMatchObject({ reason: 'do_not_contact' });
    // Un dominio de empresa sigue limitado.
    expect(await setup({ channelValue: 'ana@acme.com', domainEventAt: recent }).check()).toMatchObject({ reason: 'rate_limited_domain' });
  });

  it('domainCooldownDays = 0 desactiva el límite por dominio', async () => {
    const { check } = setup({ domainEventAt: new Date(NOW.getTime() - 1000), limits: { ...DEFAULT_SEND_LIMITS, domainCooldownDays: 0 } });
    expect(await check()).toMatchObject({ ok: true });
  });

  it('offer_outdated: lifecycle OUTDATED, certainty OUTDATED o sin reverificar en 7 días (RULE-006)', async () => {
    const mk = (jobOpportunity: State['jobOpportunity']) => setup({ jobOpportunity }).check();
    const fresh = new Date(NOW.getTime() - DAY);
    expect(await mk({ lifecycle: 'OUTDATED', certainty: 'OUTDATED', lastVerifiedAt: fresh })).toMatchObject({ reason: 'offer_outdated' });
    expect(await mk({ lifecycle: 'VERIFIED_ACTIVE', certainty: 'OUTDATED', lastVerifiedAt: fresh })).toMatchObject({ reason: 'offer_outdated' });
    expect(await mk({ lifecycle: 'VERIFIED_ACTIVE', certainty: 'VERIFIED_VACANCY', lastVerifiedAt: new Date(NOW.getTime() - 8 * DAY) })).toMatchObject({ reason: 'offer_outdated' });
    expect(await mk({ lifecycle: 'VERIFIED_ACTIVE', certainty: 'VERIFIED_VACANCY', lastVerifiedAt: new Date(NOW.getTime() - 6 * DAY) })).toMatchObject({ ok: true });
  });

  it('offer_closed: oferta duplicada/cerrada', async () => {
    const { check } = setup({ jobOpportunity: { lifecycle: 'DUPLICATE', certainty: 'OUTDATED', lastVerifiedAt: NOW } });
    expect(await check()).toMatchObject({ ok: false, reason: 'offer_closed' });
  });

  it('un borrador sin oferta (objetivo de empresa) no se valida contra ofertas', async () => {
    const { check } = setup({ jobOpportunity: null, jobOpportunityId: null, companyTargetId: 'ct-1' });
    expect(await check()).toMatchObject({ ok: true });
  });

  it('already_sent: ya hay un envío igual al mismo destinatario para el mismo objetivo', async () => {
    const { check } = setup({ duplicates: 1 });
    expect(await check()).toMatchObject({ ok: false, reason: 'already_sent' });
  });

  it('mail_account_not_connected: sin cuenta, caducada o revocada, con el código del sender', async () => {
    expect(await setup({ account: null }).check()).toMatchObject({ ok: false, reason: 'mail_account_not_connected', accountCode: 'NO_ACCOUNT' });
    expect(await setup({ account: { status: 'EXPIRED' } }).check()).toMatchObject({ accountCode: 'ACCOUNT_EXPIRED' });
    expect(await setup({ account: { status: 'REVOKED' } }).check()).toMatchObject({ accountCode: 'ACCOUNT_REVOKED' });
  });

  it('requireMailAccount=false (verify: el MCP usa su propia cuenta) no mira la cuenta', async () => {
    const { check, prisma } = setup({ account: null });
    expect(await check({ requireMailAccount: false })).toMatchObject({ ok: true });
    expect(prisma.mailAccount.findFirst).not.toHaveBeenCalled();
  });

  it('orden: aprobación, hash, lista, límites, oferta, duplicado, cuenta', async () => {
    const everything = () =>
      setup({
        blocked: true,
        firstContactsToday: 99,
        domainEventAt: NOW,
        jobOpportunity: { lifecycle: 'OUTDATED', certainty: 'OUTDATED', lastVerifiedAt: NOW },
        duplicates: 1,
        account: null,
      });
    const a = everything();
    a.s.approvals = [];
    expect((await a.check()) as { reason: string }).toMatchObject({ reason: 'no_valid_approval' });
    const b = everything();
    b.s.approvals[0].approvedHash = 'x';
    expect(await b.check()).toMatchObject({ reason: 'content_changed' });
    expect(await everything().check()).toMatchObject({ reason: 'do_not_contact' });
    expect(await setup({ firstContactsToday: 99, domainEventAt: NOW, jobOpportunity: { lifecycle: 'OUTDATED', certainty: 'OUTDATED', lastVerifiedAt: NOW }, duplicates: 1, account: null }).check()).toMatchObject({ reason: 'rate_limited_daily' });
    expect(await setup({ domainEventAt: NOW, jobOpportunity: { lifecycle: 'OUTDATED', certainty: 'OUTDATED', lastVerifiedAt: NOW }, duplicates: 1, account: null }).check()).toMatchObject({ reason: 'rate_limited_domain' });
    expect(await setup({ jobOpportunity: { lifecycle: 'OUTDATED', certainty: 'OUTDATED', lastVerifiedAt: NOW }, duplicates: 1, account: null }).check()).toMatchObject({ reason: 'offer_outdated' });
    expect(await setup({ duplicates: 1, account: null }).check()).toMatchObject({ reason: 'already_sent' });
    expect(await setup({ account: null }).check()).toMatchObject({ reason: 'mail_account_not_connected' });
  });
});

describe('SendGuard · primer contacto (DEC-092)', () => {
  it('primer contacto: sin hilo, sin envíos previos al destinatario y sin seguimiento', async () => {
    const r = await setup().check();
    expect(r).toMatchObject({ ok: true, firstContact: true });
  });

  it('respuesta en un hilo existente (hay MailMessage con el destinatario) NO es primer contacto y no cuenta para los límites', async () => {
    const { check, calls } = setup({ threadMessages: 2, firstContactsToday: 20, domainEventAt: NOW });
    expect(await check()).toMatchObject({ ok: true, firstContact: false });
    expect(calls).not.toContain('daily');
    expect(calls).not.toContain('domain');
  });

  it('un envío previo (backend o MCP) al mismo destinatario, aunque Gmail no se haya sincronizado, tampoco es primer contacto', async () => {
    expect(await setup({ priorDelivered: 1 }).check()).toMatchObject({ ok: true, firstContact: false });
  });

  it('un seguimiento al MISMO destinatario (ya recibió un correo) no es primer contacto, haya o no FollowUpAction', async () => {
    expect(await setup({ followUps: 1, priorDelivered: 1, firstContactsToday: 20 }).check()).toMatchObject({ ok: true, firstContact: false });
  });

  it('otro destinatario del mismo objetivo con un FollowUpAction SÍ es primer contacto y cuenta para los límites (DEC-092)', async () => {
    const free = await setup({ followUps: 1 }).check();
    expect(free).toMatchObject({ ok: true, firstContact: true });
    const full = await setup({ followUps: 1, firstContactsToday: 20 }).check();
    expect(full).toMatchObject({ ok: false, reason: 'rate_limited_daily' });
  });

  it('el hilo se busca por el email normalizado (mayúsculas, «Nombre <x@y>»)', async () => {
    const { check, prisma } = setup({ channelValue: 'Ana <RRHH@Acme.com>' });
    await check();
    expect(prisma.mailMessage.count).toHaveBeenCalledWith({ where: { contact: { email: 'rrhh@acme.com' } } });
  });
});

describe('SendGuard · consumo atómico de la aprobación', () => {
  it('con consume=true y todo ok gasta la aprobación una sola vez (updateMany con usedAt:null)', async () => {
    const { check, prisma } = setup();
    expect(await check({ consume: true })).toMatchObject({ ok: true, approvalId: 'ap-1' });
    expect(prisma.outreachApproval.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.outreachApproval.updateMany.mock.calls[0][0].where).toMatchObject({ id: 'ap-1', usedAt: null });
  });

  it('con consume=false no la gasta', async () => {
    const { check, prisma } = setup();
    await check({ consume: false });
    expect(prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
  });

  it('un bloqueo NO consume la aprobación, sea cual sea la razón', async () => {
    for (const over of [{ blocked: true }, { firstContactsToday: 20 }, { duplicates: 1 }, { account: null }]) {
      const { check, prisma } = setup(over);
      expect(await check({ consume: true })).toMatchObject({ ok: false });
      expect(prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
    }
  });

  it('si otra petición la gastó entre la comprobación y el consumo: approval_already_used', async () => {
    const { check } = setup({ consumeCount: 0 });
    expect(await check({ consume: true })).toMatchObject({ ok: false, reason: 'approval_already_used' });
  });
});

describe('SendGuard · parada de emergencia (AC11)', () => {
  it('con la parada activa bloquea con kill_switch, sin gastar la aprobación y antes de cualquier otra comprobación', async () => {
    const { check, prisma, calls } = setup({ killSwitch: true });
    expect(await check({ consume: true })).toMatchObject({ ok: false, reason: 'kill_switch' });
    expect(prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('bloquea también sin consumir (verify de sondeo) y con la cola (gracia y reutilización)', async () => {
    const a = setup({ killSwitch: true });
    expect(await a.check()).toMatchObject({ ok: false, reason: 'kill_switch' });
    const b = setup({ killSwitch: true });
    expect(await b.check({ consume: true, reuseConsumed: true, approvalId: 'ap-1', expiryGraceUntil: new Date(NOW.getTime() + DAY) })).toMatchObject({ ok: false, reason: 'kill_switch' });
  });

  it('al quitarla, la misma aprobación sigue valiendo (no se gastó)', async () => {
    const { s, check, prisma } = setup({ killSwitch: true });
    expect(await check({ consume: true })).toMatchObject({ reason: 'kill_switch' });
    s.killSwitch = false;
    expect(await check({ consume: true })).toMatchObject({ ok: true, approvalId: 'ap-1' });
    expect(prisma.outreachApproval.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('SendGuard · cola (B1-S3)', () => {
  it('un bloqueo por límite devuelve la aprobación que casa (la cola la reutiliza) sin gastarla', async () => {
    const { check, prisma } = setup({ firstContactsToday: 20 });
    expect(await check({ consume: true })).toMatchObject({ ok: false, reason: 'rate_limited_daily', approvalId: 'ap-1' });
    expect(prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
  });

  it('expiryGraceUntil: una aprobación caducada sigue valiendo hasta el tope, y se gasta sin exigir expiresAt', async () => {
    const { s, check, prisma } = setup();
    s.approvals[0].expiresAt = new Date(NOW.getTime() - 5 * DAY);
    const within = await check({ consume: true, expiryGraceUntil: new Date(NOW.getTime() + 1000) });
    expect(within).toMatchObject({ ok: true, approvalId: 'ap-1' });
    expect(prisma.outreachApproval.updateMany.mock.calls[0][0].where).toEqual({ id: 'ap-1', usedAt: null });
    // pasado el tope: caducada de verdad
    expect(await check({ expiryGraceUntil: new Date(NOW.getTime() - 1000) })).toMatchObject({
      ok: false,
      reason: 'no_valid_approval',
    });
    expect(await check()).toMatchObject({ ok: false, reason: 'no_valid_approval' });
  });

  it('sin gracia, consumir sigue exigiendo expiresAt > now', async () => {
    const { check, prisma } = setup();
    await check({ consume: true });
    expect(prisma.outreachApproval.updateMany.mock.calls[0][0].where.expiresAt).toBeDefined();
  });

  it('reuseConsumed: reintento con la aprobación ya gastada, sin volver a consumir; una sin gastar no vale', async () => {
    const used = setup();
    used.s.approvals[0].usedAt = new Date(NOW.getTime() - 60_000);
    used.s.approvals[0].expiresAt = new Date(NOW.getTime() - DAY);
    expect(await used.check({ consume: true, reuseConsumed: true, approvalId: 'ap-1' })).toMatchObject({ ok: true, approvalId: 'ap-1' });
    expect(used.prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
    // sin la opción, una usada es inválida
    expect(await used.check({ consume: true })).toMatchObject({ ok: false, reason: 'no_valid_approval' });
    // con la opción pero aprobación sin gastar: no es un reintento legítimo
    expect(await setup().check({ reuseConsumed: true })).toMatchObject({ ok: false, reason: 'no_valid_approval' });
  });

  it('reuseConsumed sin approvalId se rechaza (no se reutiliza «alguna» aprobación gastada)', async () => {
    const used = setup();
    used.s.approvals[0].usedAt = new Date(NOW.getTime() - 60_000);
    expect(await used.check({ reuseConsumed: true })).toMatchObject({ ok: false, reason: 'no_valid_approval' });
  });

  it('una reserva de envío (SEND_ATTEMPT reserved) cuenta como entregado para los límites', async () => {
    const { prisma, check } = setup({ firstContactsToday: 0 });
    await check();
    const where = prisma.communicationEvent.count.mock.calls.find((c: any) => c[0].where.occurredAt?.gte)![0].where;
    expect(JSON.stringify(where.OR)).toContain('reserved');
  });

  it('usa el cliente de la transacción (db) y no el global', async () => {
    const { s, guard, prisma } = setup();
    void s;
    const tx = { ...prisma, outreachDraft: { findUnique: vi.fn().mockResolvedValue(null) } };
    const r = await guard.check({ draftId: 'dr-1', now: NOW, consume: false, requireMailAccount: false, db: tx as never });
    expect(r).toMatchObject({ ok: false, reason: 'no_valid_approval' });
    expect(tx.outreachDraft.findUnique).toHaveBeenCalled();
    expect(prisma.outreachDraft.findUnique).not.toHaveBeenCalled();
  });
});

describe('SendGuard · línea de baja (B1-S4, AC8)', () => {
  it('missing_unsubscribe_line: un primer contacto cuyo cuerpo no lleva la línea se bloquea (sin gastar la aprobación)', async () => {
    const s = setup({ body: 'Hola' });
    const r = await s.check({ consume: true });
    expect(r).toMatchObject({ ok: false, reason: 'missing_unsubscribe_line', approvalId: 'ap-1' });
    expect(s.prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
  });

  it('sin hilo ni envíos previos exige la línea; con ella pasa', async () => {
    expect(await setup().check()).toMatchObject({ ok: true, firstContact: true });
  });

  it('una respuesta en un hilo existente no necesita la línea', async () => {
    expect(await setup({ body: 'Hola', threadMessages: 2 }).check()).toMatchObject({ ok: true, firstContact: false });
  });

  it('un seguimiento a quien ya recibió un correo no necesita la línea', async () => {
    expect(await setup({ body: 'Hola', priorDelivered: 1 }).check()).toMatchObject({ ok: true, firstContact: false });
  });

  it('se exige la línea GUARDADA en el borrador, no la configurada ahora: cambiar el texto no bloquea lo ya aprobado', async () => {
    const custom = { ...DEFAULT_SEND_LIMITS, unsubscribeLine: 'Responde BAJA y paro.' };
    expect(await setup({ limits: custom }).check()).toMatchObject({ ok: true, firstContact: true });
  });

  it('bloquea si el borrador no tiene línea guardada o si el cuerpo no TERMINA con ella', async () => {
    expect(await setup({ unsubscribeLine: null }).check()).toMatchObject({ ok: false, reason: 'missing_unsubscribe_line' });
    const mid = `${DEFAULT_SEND_LIMITS.unsubscribeLine}\n\nY después más texto.`;
    expect(await setup({ body: mid }).check()).toMatchObject({ ok: false, reason: 'missing_unsubscribe_line' });
  });
});

describe('SendGuard · plantilla y adjunto (B2)', () => {
  const channelId = 'ch-1';
  // Borrador con plantilla: la aprobación cubre el hash del snapshot, no el de siempre.
  async function templated(build: () => Promise<unknown>, approved = 'snap-hash') {
    const h = setup();
    const draft = { ...(await (h.prisma.outreachDraft.findUnique as any)()), templateKey: 'tech', templateVersion: 1 };
    h.prisma.outreachDraft.findUnique.mockImplementation(() => Promise.resolve({ ...draft, approvals: h.s.approvals }));
    h.s.approvals[0].approvedHash = approved;
    const snapshots = { build: vi.fn().mockImplementation(build) };
    const guard = new SendGuard(h.prisma as never, { isBlocked: vi.fn().mockResolvedValue(false) } as never, { get: vi.fn().mockResolvedValue({ sendLimits: h.s.limits, killSwitch: false }) } as never, snapshots as never);
    return { ...h, guard, snapshots, channelId };
  }
  const snap = (approvalHash: string) => ({ approvalHash, mail: { body: 't', html: '<p>', attachments: [] }, approvedAttachments: [] });

  it('ok y devuelve el snapshot re-renderizado cuando el hash aprobado coincide', async () => {
    const h = await templated(() => Promise.resolve(snap('snap-hash')));
    const out = await h.guard.check({ draftId: 'dr-1', now: NOW, consume: false, requireMailAccount: true });
    expect(out).toMatchObject({ ok: true, snapshot: { approvalHash: 'snap-hash' } });
  });

  it('content_changed si el render/plantilla/PDF de ahora no es lo aprobado, sin gastar la aprobación', async () => {
    const h = await templated(() => Promise.resolve(snap('otro-hash')));
    const out = await h.guard.check({ draftId: 'dr-1', now: NOW, consume: true, requireMailAccount: true });
    expect(out).toMatchObject({ ok: false, reason: 'content_changed' });
    expect(h.prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
  });

  it('content_changed si no se puede rehacer (PDF alterado, plantilla retirada…)', async () => {
    const { SnapshotError } = await import('./draft-snapshot.service.js');
    const h = await templated(() => Promise.reject(new SnapshotError('tampered')));
    expect(await h.guard.check({ draftId: 'dr-1', now: NOW, consume: true, requireMailAccount: true })).toMatchObject({ ok: false, reason: 'content_changed' });
    expect(h.prisma.outreachApproval.updateMany).not.toHaveBeenCalled();
  });

  it('un error inesperado no se disfraza de bloqueo: se propaga', async () => {
    const h = await templated(() => Promise.reject(new Error('boom')));
    await expect(h.guard.check({ draftId: 'dr-1', now: NOW, consume: false, requireMailAccount: true })).rejects.toThrow('boom');
  });

  it('un borrador con plantilla aprobado con el hash clásico (sin snapshot) no sale', async () => {
    const h = setup();
    const draft = { ...(await (h.prisma.outreachDraft.findUnique as any)()), templateKey: 'tech', templateVersion: 1 };
    h.prisma.outreachDraft.findUnique.mockImplementation(() => Promise.resolve({ ...draft, approvals: h.s.approvals }));
    const guard = new SendGuard(h.prisma as never, { isBlocked: vi.fn() } as never, { get: vi.fn().mockResolvedValue({ sendLimits: h.s.limits, killSwitch: false }) } as never, { build: () => Promise.resolve(snap('snap-hash')) } as never);
    expect(await guard.check({ draftId: 'dr-1', now: NOW, consume: false, requireMailAccount: true })).toMatchObject({ ok: false, reason: 'content_changed' });
  });
});
