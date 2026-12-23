import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_SEND_ATTEMPTS,
  QUEUE_APPROVAL_CAP_HOURS,
  RETRY_BACKOFF_MINUTES,
  SendQueueService,
} from './send-queue.service.js';
import type { ExecuteOutcome } from './send-executor.js';

const HOUR = 60 * 60 * 1000;
// martes 2026-12-01 10:30 Madrid (09:30Z): dentro del horario laboral
const NOW = new Date('2026-12-01T09:30:00Z');

interface Row {
  id: string;
  draftId: string;
  approvalId: string;
  status: 'QUEUED' | 'SENT' | 'CANCELLED';
  notBefore: Date;
  queuedAt: Date;
  reason: string;
  attempts: number;
  approvalConsumed: boolean;
  lastError: string | null;
  cancelReason: string | null;
  finishedAt: Date | null;
  sendingAt: Date | null;
}

function setup(over: Partial<Row> = {}, outcome?: ExecuteOutcome) {
  const row: Row = {
    id: 'q-1',
    draftId: 'dr-1',
    approvalId: 'ap-1',
    status: 'QUEUED',
    notBefore: new Date(NOW.getTime() - 60_000),
    queuedAt: new Date(NOW.getTime() - 2 * HOUR),
    reason: 'rate_limited_daily',
    attempts: 0,
    approvalConsumed: false,
    lastError: null,
    cancelReason: null,
    finishedAt: null,
    sendingAt: null,
    ...over,
  };
  const prisma = {
    queuedSend: {
      findMany: vi.fn().mockImplementation(() => Promise.resolve(row.status === 'QUEUED' && row.notBefore <= NOW ? [{ ...row }] : [])),
      updateMany: vi.fn().mockImplementation(({ where, data }) => {
        if (where.status && row.status !== where.status) return Promise.resolve({ count: 0 });
        if (where.notBefore && where.notBefore.getTime() !== row.notBefore.getTime()) return Promise.resolve({ count: 0 });
        Object.assign(row, data);
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  prisma.queuedSend.updateMany.mock.calls.length;
  const approvalRow = { usedElsewhere: false };
  (prisma as Record<string, unknown>).communicationEvent = { findFirst: vi.fn().mockImplementation(() => Promise.resolve(approvalRow.usedElsewhere ? { id: 'e' } : null)) };
  const settings = { get: vi.fn().mockResolvedValue({ sendLimits: { recipientDefaultTimezone: 'Europe/Madrid' } }) };
  const executor = { run: vi.fn().mockResolvedValue(outcome), reconcileLatest: vi.fn().mockResolvedValue(false), reconcileAttempt: vi.fn().mockResolvedValue('not_found'), pendingAttempts: vi.fn().mockResolvedValue([]), draftIdOfAttempt: vi.fn().mockResolvedValue('dr-1') };
  const audit = { record: vi.fn().mockResolvedValue({}) };
  const notifications = { notify: vi.fn().mockResolvedValue({}) };
  const service = new SendQueueService(prisma as never, executor as never, audit as never, notifications as never, settings as never);
  return { approvalRow, settings, row, prisma, executor, audit, notifications, service };
}

const sent: ExecuteOutcome = { kind: 'sent', approvalId: 'ap-1', event: { providerMessageId: 'm-1' } as never };
const blocked = (reason: string, retryAfter?: Date): ExecuteOutcome =>
  ({ kind: 'blocked', verdict: { ok: false, reason, retryAfter } }) as never;

describe('SendQueueService.processDue', () => {
  it('envía los vencidos, marca SENT y notifica «Correo enviado»', async () => {
    const { service, row, executor, notifications } = setup({}, sent);
    expect(await service.processDue(NOW)).toMatchObject({ sent: 1 });
    expect(row.status).toBe('SENT');
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Correo enviado', kind: 'SEND_QUEUE' }));
    // vuelve a pasar el guard completo (consume dentro del executor) con la misma aprobación
    expect(executor.run).toHaveBeenCalledWith('dr-1', expect.objectContaining({ approvalId: 'ap-1', reuseConsumed: false }));
  });

  it('no toma los que aún no vencieron', async () => {
    const { service, executor } = setup({ notBefore: new Date(NOW.getTime() + HOUR) }, sent);
    expect(await service.processDue(NOW)).toMatchObject({ sent: 0 });
    expect(executor.run).not.toHaveBeenCalled();
  });

  it('si otro proceso reclamó la fila, no se envía dos veces', async () => {
    const { service, prisma, executor } = setup({}, sent);
    prisma.queuedSend.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await service.processDue(NOW)).toMatchObject({ sent: 0, skipped: 1 });
    expect(executor.run).not.toHaveBeenCalled();
  });

  it('vuelve a dar límite: re-encola con el nuevo notBefore dentro del horario laboral, sin cancelar', async () => {
    // el límite diario se levanta el sábado 2026-12-05 12:00Z -> lunes 09:00 Madrid = 08:00Z
    const { service, row, notifications } = setup({}, blocked('rate_limited_daily', new Date('2026-12-05T12:00:00Z')));
    expect(await service.processDue(NOW)).toMatchObject({ requeued: 1 });
    expect(row.status).toBe('QUEUED');
    expect(row.notBefore.toISOString()).toBe('2026-12-07T08:00:00.000Z');
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it.each([
    ['content_changed'],
    ['do_not_contact'],
    ['offer_outdated'],
    ['offer_closed'],
    ['already_sent'],
    ['mail_account_not_connected'],
    ['no_valid_approval'],
  ])('bloqueo %s: cancela con su motivo y notifica', async (reason) => {
    const { service, row, notifications, audit } = setup({}, blocked(reason));
    expect(await service.processDue(NOW)).toMatchObject({ cancelled: 1 });
    expect(row.status).toBe('CANCELLED');
    expect(row.cancelReason).toBe(reason);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Correo en cola cancelado', severity: 'WARNING' }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'communication.queue_cancelled' }));
  });

  it('parada de emergencia: la fila sigue en cola (no se cancela ni se notifica) y no se gasta nada', async () => {
    const { service, row, notifications, audit } = setup({}, blocked('kill_switch'));
    expect(await service.processDue(NOW)).toMatchObject({ requeued: 1, cancelled: 0, sent: 0 });
    expect(row.status).toBe('QUEUED');
    expect(row.cancelReason).toBeNull();
    expect(row.approvalConsumed).toBe(false);
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'communication.queue_cancelled' }));
  });

  it('con la parada activa el lote ni se lee: las filas retenidas no ocupan plazas ni se tocan', async () => {
    const { service, row, settings, prisma, executor } = setup({}, sent);
    settings.get.mockResolvedValue({ killSwitch: true, sendLimits: { recipientDefaultTimezone: 'Europe/Madrid' } });
    const before = row.notBefore.getTime();
    expect(await service.processDue(NOW)).toMatchObject({ sent: 0, requeued: 0, cancelled: 0, skipped: 0 });
    expect(prisma.queuedSend.findMany).not.toHaveBeenCalled();
    expect(prisma.queuedSend.updateMany).not.toHaveBeenCalled();
    expect(executor.run).not.toHaveBeenCalled();
    expect(row.notBefore.getTime()).toBe(before);
  });

  it('tope de 72 h: pasa al guard como gracia = queuedAt + 72 h (constante única)', async () => {
    expect(QUEUE_APPROVAL_CAP_HOURS).toBe(72);
    const queuedAt = new Date(NOW.getTime() - 30 * HOUR);
    const { service, executor } = setup({ queuedAt }, sent);
    await service.processDue(NOW);
    expect(executor.run.mock.calls[0][1].expiryGraceUntil.getTime()).toBe(queuedAt.getTime() + 72 * HOUR);
  });

  it('pasado el tope el guard dice no_valid_approval: se cancela y se avisa para reaprobar', async () => {
    const { service, row, notifications } = setup({ queuedAt: new Date(NOW.getTime() - 80 * HOUR) }, blocked('no_valid_approval'));
    await service.processDue(NOW);
    expect(row.cancelReason).toBe('no_valid_approval');
    expect(notifications.notify.mock.calls[0][0].body).toMatch(/vuelve a aprobar/);
  });

  it('fallo transitorio: reintenta con backoff y marca la aprobación como gastada', async () => {
    const failed: ExecuteOutcome = { kind: 'failed', approvalId: 'ap-1', code: 'PROVIDER_ERROR', message: 'gmail 503', transient: true };
    const { service, row, notifications } = setup({}, failed);
    expect(await service.processDue(NOW)).toMatchObject({ retried: 1 });
    expect(row).toMatchObject({ status: 'QUEUED', attempts: 1, approvalConsumed: true, lastError: 'gmail 503' });
    expect(row.notBefore.getTime()).toBe(NOW.getTime() + RETRY_BACKOFF_MINUTES[0] * 60_000);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('el reintento reutiliza la aprobación gastada (reuseConsumed) y sin gracia', async () => {
    const { service, executor } = setup({ attempts: 1, approvalConsumed: true }, sent);
    await service.processDue(NOW);
    expect(executor.run).toHaveBeenCalledWith('dr-1', expect.objectContaining({ reuseConsumed: true, expiryGraceUntil: undefined }));
  });

  it(`tras ${MAX_SEND_ATTEMPTS} fallos transitorios se cancela y se notifica`, async () => {
    const failed: ExecuteOutcome = { kind: 'failed', approvalId: 'ap-1', code: 'PROVIDER_ERROR', message: 'gmail 503', transient: true };
    const { service, row, notifications } = setup({ attempts: MAX_SEND_ATTEMPTS - 1, approvalConsumed: true }, failed);
    expect(await service.processDue(NOW)).toMatchObject({ cancelled: 1 });
    expect(row).toMatchObject({ status: 'CANCELLED', cancelReason: 'retries_exhausted', attempts: MAX_SEND_ATTEMPTS });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('error definitivo (cuenta revocada, destinatario inválido): no reintenta, cancela con el código', async () => {
    for (const code of ['ACCOUNT_REVOKED', 'INVALID_RECIPIENT'] as const) {
      const failed: ExecuteOutcome = { kind: 'failed', approvalId: 'ap-1', code, message: 'x', transient: false };
      const { service, row } = setup({}, failed);
      expect(await service.processDue(NOW)).toMatchObject({ cancelled: 1, retried: 0 });
      expect(row).toMatchObject({ status: 'CANCELLED', cancelReason: code });
    }
  });

  it('retrasos de reintento: solo los que se usan (2 y 10 min)', () => {
    expect(RETRY_BACKOFF_MINUTES).toEqual([2, 10]);
  });

  it('reintento con aprobación ya gastada: también aplica el tope de 72 h desde queuedAt (cancela sin enviar)', async () => {
    const { service, row, executor } = setup({ approvalConsumed: true, attempts: 1, queuedAt: new Date(NOW.getTime() - 73 * HOUR) }, sent);
    expect(await service.processDue(NOW)).toMatchObject({ cancelled: 1 });
    expect(executor.run).not.toHaveBeenCalled();
    expect(row.cancelReason).toBe('queue_cap_exceeded');
  });

  it('aprobación gastada por otra vía (MCP): cancela con «enviado por otra vía», no «caducó»', async () => {
    const h = setup({}, blocked('no_valid_approval'));
    h.approvalRow.usedElsewhere = true;
    await h.service.processDue(NOW);
    expect(h.row.cancelReason).toBe('sent_via_other_path');
    expect(h.notifications.notify.mock.calls[0][0].body).toMatch(/otra vía/);
  });

  it('aprobación sin SENT ni intento MCP con ese approvalId: no se dice «otra vía», se conserva el motivo', async () => {
    const h = setup({}, blocked('no_valid_approval'));
    await h.service.processDue(NOW);
    expect(h.row.cancelReason).toBe('no_valid_approval');
  });

  it('antes de cualquier reintento concilia con Gmail: si el correo ya salió, cierra como SENT sin reenviar', async () => {
    const h = setup({ approvalConsumed: true, attempts: 1 }, sent);
    h.executor.reconcileLatest.mockResolvedValue(true);
    expect(await h.service.processDue(NOW)).toMatchObject({ sent: 1 });
    expect(h.executor.run).not.toHaveBeenCalled();
    expect(h.row.status).toBe('SENT');
  });

  it('reconcilePending: concilia los intentos pendientes y cuenta los que aparecieron', async () => {
    const h = setup({}, sent);
    h.executor.pendingAttempts.mockResolvedValue(['a1', 'a2']);
    h.executor.reconcileAttempt.mockResolvedValueOnce('sent').mockResolvedValueOnce('not_found');
    expect(await h.service.reconcilePending(NOW)).toEqual({ reconciled: 1, checked: 2 });
  });

  it('reconcilePending: un SENT tardío (tras NOT_SENT) avisa a la persona', async () => {
    const h = setup({}, sent);
    h.executor.pendingAttempts.mockResolvedValue(['a1']);
    h.executor.reconcileAttempt.mockResolvedValue('late_sent');
    h.executor.draftIdOfAttempt.mockResolvedValue('dr-1');
    expect(await h.service.reconcilePending(NOW)).toEqual({ reconciled: 1, checked: 1 });
    expect(h.notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'WARNING', title: expect.stringMatching(/salió/) }));
  });

  it('la zona por defecto sale de sendLimits.recipientDefaultTimezone', async () => {
    // límite levantado el sábado 2026-12-05 12:00Z; en Caracas es sábado -> lunes 09:00 Caracas = 13:00Z
    const h = setup({}, blocked('rate_limited_daily', new Date('2026-12-05T12:00:00Z')));
    h.settings.get.mockResolvedValue({ sendLimits: { recipientDefaultTimezone: 'America/Caracas' } });
    await h.service.processDue(NOW);
    expect(h.row.notBefore.toISOString()).toBe('2026-12-07T13:00:00.000Z');
  });

  it('SENDING sin resultado (proceso caído tras reclamar): nunca reenvía; pasa a UNKNOWN_OUTCOME y avisa', async () => {
    const { service, row, executor, notifications } = setup({ sendingAt: new Date(NOW.getTime() - 10 * 60_000) }, sent);
    expect(await service.processDue(NOW)).toMatchObject({ unknown: 1, sent: 0 });
    expect(executor.run).not.toHaveBeenCalled();
    expect(row.status).toBe('UNKNOWN_OUTCOME');
    expect(notifications.notify.mock.calls[0][0].body).toMatch(/Gmail/);
  });

  it('el executor devuelve resultado desconocido: UNKNOWN_OUTCOME, aviso y sin reintento', async () => {
    const { service, row, notifications } = setup({}, { kind: 'unknown', approvalId: 'ap-1', message: 'timeout' } as never);
    expect(await service.processDue(NOW)).toMatchObject({ unknown: 1 });
    expect(row.status).toBe('UNKNOWN_OUTCOME');
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('una excepción inesperada en una fila no tumba el lote', async () => {
    const { service, executor } = setup({}, sent);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    executor.run.mockRejectedValueOnce(new Error('boom'));
    await expect(service.processDue(NOW)).resolves.toMatchObject({ sent: 0 });
  });
});
