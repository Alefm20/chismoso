import { describe, expect, it, vi } from 'vitest';
import { SendExecutor } from './send-executor.js';
import { MailSendError } from './mail-sender.js';

const OK = { ok: true, approvalId: 'ap-1', firstContact: true, recipientEmail: 'a@x.com', recipientDomain: 'x.com' };
type Ev = { id: string; draftId?: string; approvalId?: string; type: string; detail?: Record<string, unknown>; providerMessageId?: string; occurredAt: Date };

function setup(
  opts: {
    sender?: (input: any) => Promise<{ providerMessageId: string }>;
    failCreateOf?: string;
    findSent?: (id: string) => Promise<{ providerMessageId: string; threadId?: string } | null>;
    auditFailsOn?: string;
    advanceFails?: boolean;
  } = {},
) {
  let inTx = false;
  const events: Ev[] = [];
  const senderCalls: boolean[] = []; // ¿había una transacción abierta al llamar a Gmail?
  const matches = (e: Ev, where: any) =>
    (!where.id || e.id === where.id) &&
    (!where.type || e.type === where.type) &&
    (!where.draftId || e.draftId === where.draftId) &&
    (!where.detail || e.detail?.[where.detail.path[0]] === where.detail.equals);
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    outreachDraft: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'dr-1', recipientChannelId: 'ch-1', subject: 's', body: 'b', attachments: [], jobOpportunityId: null, companyTargetId: null }),
    },
    communicationEvent: {
      create: vi.fn().mockImplementation(({ data }) => {
        if (opts.failCreateOf === data.type) return Promise.reject(new Error('db down'));
        const e = { id: `e${events.length + 1}`, occurredAt: new Date(), ...data };
        events.push(e);
        return Promise.resolve(e);
      }),
      update: vi.fn().mockImplementation(({ where, data }) => {
        Object.assign(events.find((e) => e.id === where.id) ?? {}, data);
        return Promise.resolve({});
      }),
      updateMany: vi.fn().mockImplementation(({ where, data }) => {
        const hit = events.filter((e) => matches(e, where));
        hit.forEach((e) => Object.assign(e, data));
        return Promise.resolve({ count: hit.length });
      }),
      findUnique: vi.fn().mockImplementation(({ where }) => Promise.resolve(events.find((e) => e.id === where.id) ?? null)),
      findFirst: vi.fn().mockImplementation(({ where }) => Promise.resolve([...events].reverse().find((e) => matches(e, where)) ?? null)),
      count: vi.fn().mockImplementation(({ where }) => Promise.resolve(events.filter((e) => matches(e, where)).length)),
      findMany: vi.fn().mockImplementation(() => Promise.resolve(events.filter((e) => e.type === 'SEND_ATTEMPT' && e.detail?.reserved === true))),
    },
    queuedSend: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    companyTarget: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn().mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) => {
      inTx = true;
      try {
        return await fn(tx);
      } finally {
        inTx = false;
      }
    }),
  };
  const guard = { check: vi.fn().mockResolvedValue(OK) };
  const audit = {
    record: vi.fn().mockImplementation(({ action }) =>
      action === opts.auditFailsOn ? Promise.reject(new Error('audit down')) : Promise.resolve({}),
    ),
  };
  const applications = { advanceOnSend: vi.fn().mockImplementation(() => (opts.advanceFails ? Promise.reject(new Error('apps down')) : Promise.resolve(null))) };
  const mailSender = {
    requiresAccount: false,
    send: vi.fn().mockImplementation((input) => {
      senderCalls.push(inTx);
      return (opts.sender ?? (() => Promise.resolve({ providerMessageId: 'm-1' })))(input);
    }),
    findSent: opts.findSent ? vi.fn().mockImplementation(opts.findSent) : undefined,
  };
  const executor = new SendExecutor(prisma as never, guard as never, audit as never, applications as never, mailSender as never);
  return { executor, events, tx, guard, audit, mailSender, senderCalls, applications };
}

const actor = { type: 'PERSON', id: 'web' } as const;

describe('SendExecutor (Gmail fuera de la transacción)', () => {
  it('reserva el intento (cuenta para los límites) en la tx corta, llama a Gmail SIN transacción y luego libera la reserva y registra SENT', async () => {
    const { executor, events, senderCalls } = setup();
    const out = await executor.run('dr-1', { actor });
    expect(out.kind).toBe('sent');
    expect(senderCalls).toEqual([false]);
    expect(events.map((e) => e.type)).toEqual(['SEND_ATTEMPT', 'SENT']);
    expect(events[0].detail).toMatchObject({ reserved: false, firstContact: true, recipientDomain: 'x.com' }); // liberada al terminar
    expect(events[1].detail).toMatchObject({ firstContact: true, recipientDomain: 'x.com' });
  });

  it('la reserva está activa (reserved:true) mientras Gmail no ha respondido', async () => {
    let during: unknown;
    const h = setup();
    h.mailSender.send.mockImplementation(() => {
      during = h.events[0].detail;
      return Promise.resolve({ providerMessageId: 'm' });
    });
    await h.executor.run('dr-1', { actor });
    expect(during).toMatchObject({ reserved: true });
  });

  it('cada intento lleva su propio Message-ID: se guarda en el SEND_ATTEMPT y se pasa al sender con señal y timeout', async () => {
    const h = setup();
    await h.executor.run('dr-1', { actor, sendTimeoutMs: 777 });
    const input = h.mailSender.send.mock.calls[0][0];
    expect(input.messageId).toMatch(/^[0-9a-f-]{36}@findwork\.local$/);
    expect(h.events[0].detail).toMatchObject({ messageId: input.messageId });
    expect(input.signal).toBeInstanceOf(AbortSignal);
    expect(input.timeoutMs).toBe(777);
    await h.executor.run('dr-1', { actor });
    expect(h.mailSender.send.mock.calls[1][0].messageId).not.toBe(input.messageId);
  });

  it('con fila de cola marca sendingAt en la tx corta', async () => {
    const { executor, tx } = setup();
    await executor.run('dr-1', { actor, queueId: 'q-1' });
    expect(tx.queuedSend.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'q-1' }, data: { sendingAt: expect.any(Date) } }));
  });

  it('Gmail acepta pero falla la tx de resultado: desconocido (con attemptId), sin reenvío, Gmail se llamó una sola vez', async () => {
    const { executor, mailSender, audit } = setup({ failCreateOf: 'SENT' });
    const out = await executor.run('dr-1', { actor });
    expect(out).toMatchObject({ kind: 'unknown', attemptId: expect.any(String) });
    expect(mailSender.send).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'communication.send_outcome_unknown' }));
  });

  it('timeout de Gmail (sin respuesta): desconocido y aborta la petición real', async () => {
    let signal: AbortSignal | undefined;
    const { executor } = setup({ sender: (i) => { signal = i.signal; return new Promise(() => undefined); } });
    const out = await executor.run('dr-1', { actor, sendTimeoutMs: 20 });
    expect(out.kind).toBe('unknown');
    expect(signal?.aborted).toBe(true);
  });

  it('error desconocido del sender (ECONNRESET, 5xx…): desconocido, la reserva se retiene, sin ERROR ni reintento', async () => {
    const { executor, events } = setup({ sender: () => Promise.reject(new MailSendError('OUTCOME_UNKNOWN', 'reset')) });
    expect((await executor.run('dr-1', { actor })).kind).toBe('unknown');
    expect(events.map((e) => e.type)).toEqual(['SEND_ATTEMPT']);
    expect(events[0].detail).toMatchObject({ reserved: true });
  });

  it('una excepción sin clasificar también es desconocida (nunca «transitoria»)', async () => {
    const { executor } = setup({ sender: () => Promise.reject(new Error('boom')) });
    expect((await executor.run('dr-1', { actor })).kind).toBe('unknown');
  });

  it('error explícito reintentable: transitorio, libera la reserva y deja ERROR', async () => {
    const { executor, events } = setup({ sender: () => Promise.reject(new MailSendError('PROVIDER_ERROR', 'gmail 429')) });
    const out = await executor.run('dr-1', { actor });
    expect(out).toMatchObject({ kind: 'failed', transient: true, code: 'PROVIDER_ERROR' });
    expect(events.map((e) => e.type)).toEqual(['SEND_ATTEMPT', 'ERROR']);
    expect(events[0].detail).toMatchObject({ reserved: false, messageId: expect.any(String) });
  });

  it('rechazo definitivo (4xx): falla sin transitoriedad', async () => {
    const { executor } = setup({ sender: () => Promise.reject(new MailSendError('PROVIDER_REJECTED', 'bad request')) });
    expect(await executor.run('dr-1', { actor })).toMatchObject({ kind: 'failed', transient: false, code: 'PROVIDER_REJECTED' });
  });

  it('si fallan la auditoría o el avance de la candidatura TRAS registrar SENT, sigue siendo «sent» (no desconocido)', async () => {
    const a = setup({ auditFailsOn: 'communication.sent' });
    expect((await a.executor.run('dr-1', { actor })).kind).toBe('sent');
    const b = setup({ advanceFails: true });
    expect((await b.executor.run('dr-1', { actor })).kind).toBe('sent');
  });

  it('tras un envío real a un prospecto, la empresa pasa a CONTACTED solo desde NEW o RESEARCHED, con auditoría', async () => {
    const h = setup();
    h.tx.outreachDraft.findUniqueOrThrow.mockResolvedValue({ id: 'dr-1', recipientChannelId: 'ch-1', subject: 's', body: 'b', attachments: [], jobOpportunityId: null, companyTargetId: 'ct-1' });
    expect((await h.executor.run('dr-1', { actor })).kind).toBe('sent');
    expect(h.tx.companyTarget.updateMany).toHaveBeenCalledWith({
      where: { id: 'ct-1', status: { in: ['NEW', 'RESEARCHED'] } },
      data: { status: 'CONTACTED' },
    });
    expect(h.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'company_target.contacted', entityId: 'ct-1' }));
  });

  it('si la empresa ya estaba CONTACTED o DISCARDED (0 filas), no se audita; sin empresa no se toca', async () => {
    const h = setup();
    h.tx.outreachDraft.findUniqueOrThrow.mockResolvedValue({ id: 'dr-1', recipientChannelId: 'ch-1', subject: 's', body: 'b', attachments: [], jobOpportunityId: null, companyTargetId: 'ct-1' });
    h.tx.companyTarget.updateMany.mockResolvedValue({ count: 0 });
    await h.executor.run('dr-1', { actor });
    expect(h.audit.record).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'company_target.contacted' }));
    const n = setup();
    await n.executor.run('dr-1', { actor });
    expect(n.tx.companyTarget.updateMany).not.toHaveBeenCalled();
  });

  it('si falla marcar la empresa, el envío sigue siendo «sent»', async () => {
    const h = setup();
    h.tx.outreachDraft.findUniqueOrThrow.mockResolvedValue({ id: 'dr-1', recipientChannelId: 'ch-1', subject: 's', body: 'b', attachments: [], jobOpportunityId: null, companyTargetId: 'ct-1' });
    h.tx.companyTarget.updateMany.mockRejectedValue(new Error('db down'));
    expect((await h.executor.run('dr-1', { actor })).kind).toBe('sent');
  });

  it('si no se puede leer el borrador tras enviar, no avanza nada y sigue siendo «sent»', async () => {
    const h = setup();
    h.tx.outreachDraft.findUniqueOrThrow.mockResolvedValueOnce({ id: 'dr-1', recipientChannelId: 'ch-1', subject: 's', body: 'b', attachments: [], jobOpportunityId: null, companyTargetId: 'ct-1' });
    h.tx.outreachDraft.findUniqueOrThrow.mockRejectedValue(new Error('db down'));
    expect((await h.executor.run('dr-1', { actor })).kind).toBe('sent');
    expect(h.applications.advanceOnSend).not.toHaveBeenCalled();
    expect(h.tx.companyTarget.updateMany).not.toHaveBeenCalled();
  });

  it('un envío que no sale (bloqueo) no marca la empresa', async () => {
    const h = setup();
    h.guard.check.mockResolvedValue({ ok: false, reason: 'do_not_contact' });
    await h.executor.run('dr-1', { actor });
    expect(h.tx.companyTarget.updateMany).not.toHaveBeenCalled();
  });

  it('bloqueo del guard: no reserva ni llama a Gmail', async () => {
    const h = setup();
    h.guard.check.mockResolvedValue({ ok: false, reason: 'do_not_contact' });
    expect((await h.executor.run('dr-1', { actor })).kind).toBe('blocked');
    expect(h.mailSender.send).not.toHaveBeenCalled();
    expect(h.events).toHaveLength(0);
  });
});

describe('SendExecutor · conciliación y resolución', () => {
  const unknownAttempt = async (h: ReturnType<typeof setup>) => {
    const out = await h.executor.run('dr-1', { actor });
    expect(out.kind).toBe('unknown');
    return (out as { attemptId: string }).attemptId;
  };
  const failing = { sender: () => Promise.reject(new MailSendError('OUTCOME_UNKNOWN', 'reset')) };

  it('reconcileAttempt: si el Message-ID aparece en Enviados → registra SENT, libera la reserva y cierra la fila de cola', async () => {
    const h = setup({ ...failing, findSent: async () => ({ providerMessageId: 'gm-7', threadId: 'th-7' }) });
    const id = await unknownAttempt(h);
    expect(await h.executor.reconcileAttempt(id)).toBe('sent');
    expect(h.mailSender.findSent).toHaveBeenCalledWith(h.events[0].detail!.messageId);
    expect(h.events.find((e) => e.type === 'SENT')).toMatchObject({ providerMessageId: 'gm-7' });
    expect(h.events[0].detail).toMatchObject({ reserved: false });
    expect(h.tx.queuedSend.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SENT' }) }));
    // idempotente: una segunda conciliación no duplica SENT
    expect(await h.executor.reconcileAttempt(id)).toBe('skipped');
    expect(h.events.filter((e) => e.type === 'SENT')).toHaveLength(1);
  });

  it('reconcileAttempt: si no aparece, sigue desconocido (reserva retenida)', async () => {
    const h = setup({ ...failing, findSent: async () => null });
    const id = await unknownAttempt(h);
    expect(await h.executor.reconcileAttempt(id)).toBe('not_found');
    expect(h.events[0].detail).toMatchObject({ reserved: true });
  });

  it('reconcileAttempt: si el sender no sabe buscar o la búsqueda falla → unavailable, sin cambios', async () => {
    const none = setup(failing);
    expect(await none.executor.reconcileAttempt(await unknownAttempt(none))).toBe('unavailable');
    const bad = setup({ ...failing, findSent: async () => { throw new Error('gmail down'); } });
    expect(await bad.executor.reconcileAttempt(await unknownAttempt(bad))).toBe('unavailable');
    expect(bad.events[0].detail).toMatchObject({ reserved: true });
  });

  it('reconcileLatest (antes de un reintento): encuentra el último intento aunque su reserva ya esté liberada', async () => {
    const h = setup({ sender: () => Promise.reject(new MailSendError('PROVIDER_ERROR', 'x')), findSent: async () => ({ providerMessageId: 'gm-1' }) });
    await h.executor.run('dr-1', { actor });
    expect(await h.executor.reconcileLatest('dr-1')).toBe(true);
    expect(h.events.some((e) => e.type === 'SENT')).toBe(true);
  });

  it('resolveAttempt SENT: registra el envío y libera; NOT_SENT: libera sin registrar SENT; solo una vez; solo web', async () => {
    const h = setup(failing);
    const id = await unknownAttempt(h);
    await expect(h.executor.resolveAttempt(id, 'SENT', 'plugin')).rejects.toMatchObject({ status: 403 });
    await expect(h.executor.resolveAttempt('nope', 'SENT', 'web')).rejects.toMatchObject({ status: 404 });
    await h.executor.resolveAttempt(id, 'SENT', 'web');
    expect(h.events.filter((e) => e.type === 'SENT')).toHaveLength(1);
    expect(h.events[0].detail).toMatchObject({ reserved: false });
    expect(h.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'communication.attempt_resolved', after: expect.objectContaining({ outcome: 'SENT' }) }));
    await expect(h.executor.resolveAttempt(id, 'NOT_SENT', 'web')).rejects.toMatchObject({ status: 409 });

    const n = setup({ ...failing, findSent: async () => null });
    const id2 = await unknownAttempt(n);
    await n.executor.resolveAttempt(id2, 'NOT_SENT', 'web');
    expect(n.events.some((e) => e.type === 'SENT')).toBe(false);
    expect(n.events[0].detail).toMatchObject({ reserved: false });
    expect(n.tx.queuedSend.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'CANCELLED', cancelReason: 'not_sent_confirmed' }) }));
  });

  describe('NOT_SENT consulta antes a Gmail', () => {
    it('si el correo aparece en Enviados: registra SENT y responde 409 actually_sent', async () => {
      const h = setup({ ...failing, findSent: async () => ({ providerMessageId: 'gm-late' }) });
      const id = await unknownAttempt(h);
      await expect(h.executor.resolveAttempt(id, 'NOT_SENT', 'web')).rejects.toMatchObject({ status: 409, response: { reason: 'actually_sent' } });
      expect(h.events.filter((e) => e.type === 'SENT')).toHaveLength(1);
      expect(h.events[0].detail).toMatchObject({ reserved: false });
    });

    it('si Gmail no está disponible (error o sender sin búsqueda): 503 y NO libera la reserva', async () => {
      const bad = setup({ ...failing, findSent: async () => { throw new Error('gmail down'); } });
      const id = await unknownAttempt(bad);
      await expect(bad.executor.resolveAttempt(id, 'NOT_SENT', 'web')).rejects.toMatchObject({ status: 503 });
      expect(bad.events[0].detail).toMatchObject({ reserved: true });
      const none = setup(failing);
      const id2 = await unknownAttempt(none);
      await expect(none.executor.resolveAttempt(id2, 'NOT_SENT', 'web')).rejects.toMatchObject({ status: 503 });
      expect(none.events[0].detail).toMatchObject({ reserved: true });
    });

    it('si Gmail dice «no aparece»: libera y deja el Message-ID en vigilancia 7 días; un SENT tardío se registra, audita y se avisa (late_sent)', async () => {
      let hit: { providerMessageId: string } | null = null;
      const h = setup({ ...failing, findSent: async () => hit });
      const id = await unknownAttempt(h);
      await h.executor.resolveAttempt(id, 'NOT_SENT', 'web');
      const d = h.events[0].detail as { reserved: boolean; watch: boolean; watchUntil: string };
      expect(d).toMatchObject({ reserved: false, watch: true });
      expect(new Date(d.watchUntil).getTime() - Date.now()).toBeGreaterThan(6.9 * 24 * 3600_000);
      expect(h.events.some((e) => e.type === 'SENT')).toBe(false);

      expect(await h.executor.reconcileAttempt(id)).toBe('not_found');
      hit = { providerMessageId: 'gm-tarde' };
      expect(await h.executor.reconcileAttempt(id)).toBe('late_sent');
      expect(h.events.filter((e) => e.type === 'SENT')).toHaveLength(1);
      expect(h.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'communication.late_sent_detected' }));
      expect(await h.executor.reconcileAttempt(id)).toBe('skipped'); // ya no se vigila
      expect(h.events.filter((e) => e.type === 'SENT')).toHaveLength(1);
    });

    it('un SENT tardío sobre un borrador re-encolado deja la fila nueva CANCELLED (sent_via_other_path), no SENT', async () => {
      let hit: { providerMessageId: string } | null = null;
      const h = setup({ ...failing, findSent: async () => hit });
      const id = await unknownAttempt(h);
      await h.executor.resolveAttempt(id, 'NOT_SENT', 'web');
      h.tx.queuedSend.updateMany.mockClear();
      hit = { providerMessageId: 'gm-tarde' };
      expect(await h.executor.reconcileAttempt(id)).toBe('late_sent');
      expect(h.tx.queuedSend.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'CANCELLED', cancelReason: 'sent_via_other_path' }) }),
      );
      expect(h.tx.queuedSend.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SENT' }) }));
    });

    it('un hallazgo de una reserva retenida (no tardío) sigue cerrando la fila como SENT', async () => {
      const h = setup({ ...failing, findSent: async () => ({ providerMessageId: 'gm-8' }) });
      const id = await unknownAttempt(h);
      h.tx.queuedSend.updateMany.mockClear();
      expect(await h.executor.reconcileAttempt(id)).toBe('sent');
      expect(h.tx.queuedSend.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SENT' }) }));
    });

    it('vigilancia caducada (>7 días): ya no se concilia', async () => {
      const h = setup({ ...failing, findSent: async () => ({ providerMessageId: 'x' }) });
      const id = await unknownAttempt(h);
      h.events[0].detail = { ...h.events[0].detail, reserved: false, watch: true, watchUntil: new Date(Date.now() - 1000).toISOString() };
      expect(await h.executor.reconcileAttempt(id)).toBe('skipped');
    });
  });

  it('idempotente: si ya existe un SENT con ese Message-ID no se crea otro', async () => {
    const h = setup({ ...failing, findSent: async () => ({ providerMessageId: 'gm-1' }) });
    const id = await unknownAttempt(h);
    h.events.push({ id: 'pre', draftId: 'dr-1', type: 'SENT', detail: { messageId: h.events[0].detail!.messageId }, occurredAt: new Date() });
    expect(await h.executor.reconcileAttempt(id)).toBe('skipped');
    expect(h.events.filter((e) => e.type === 'SENT')).toHaveLength(1);
  });
});

describe('SendExecutor.pendingAttempts · vigilancias (B1-S4)', () => {
  const NOW = new Date('2026-11-28T12:00:00Z');
  const ago = (ms: number) => new Date(NOW.getTime() - ms);
  const watchRow = (id: string, detail: Record<string, unknown>) => ({ id, type: 'SEND_ATTEMPT', occurredAt: ago(3600_000), detail: { watch: true, ...detail } });

  function build(rows: ReturnType<typeof watchRow>[]) {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findMany = vi.fn().mockImplementation(({ where }) =>
      Promise.resolve(where.detail?.path?.[0] === 'watch' ? rows : []),
    );
    const prisma = { communicationEvent: { findMany, updateMany } };
    const executor = new SendExecutor(prisma as never, {} as never, {} as never, {} as never, {} as never);
    return { executor, updateMany };
  }

  it('al caducar watchUntil pone watch=false y no la devuelve', async () => {
    const h = build([watchRow('old', { watchUntil: ago(1000).toISOString(), messageId: 'm' })]);
    expect(await h.executor.pendingAttempts(NOW)).toEqual([]);
    expect(h.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 'old' }), data: { detail: expect.objectContaining({ watch: false, messageId: 'm' }) } }),
    );
  });

  it('una caducada no ocupa el lote: las vivas siguen saliendo', async () => {
    const live = new Date(NOW.getTime() + 3600_000).toISOString();
    const h = build([watchRow('old', { watchUntil: ago(1000).toISOString() }), watchRow('new', { watchUntil: live })]);
    expect(await h.executor.pendingAttempts(NOW)).toEqual(['new']);
  });

  it('espacia la conciliación: una vigilancia consultada hace <30 min no se repite; a los 30 min sí', async () => {
    const live = new Date(NOW.getTime() + 3600_000).toISOString();
    const recent = build([watchRow('a', { watchUntil: live, watchCheckedAt: ago(10 * 60_000).toISOString() })]);
    expect(await recent.executor.pendingAttempts(NOW)).toEqual([]);
    const due = build([watchRow('a', { watchUntil: live, watchCheckedAt: ago(31 * 60_000).toISOString() })]);
    expect(await due.executor.pendingAttempts(NOW)).toEqual(['a']);
    const never = build([watchRow('a', { watchUntil: live })]);
    expect(await never.executor.pendingAttempts(NOW)).toEqual(['a']);
  });

  it('reconcileAttempt anota watchCheckedAt cuando la vigilancia no encuentra nada', async () => {
    const live = new Date(Date.now() + 3600_000).toISOString();
    const ev = { id: 'a', type: 'SEND_ATTEMPT', draftId: 'd', occurredAt: ago(3600_000), detail: { watch: true, reserved: false, watchUntil: live, messageId: 'm' } };
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = { communicationEvent: { findUnique: vi.fn().mockResolvedValue(ev), updateMany } };
    const sender = { findSent: vi.fn().mockResolvedValue(null) };
    const executor = new SendExecutor(prisma as never, {} as never, { record: vi.fn() } as never, {} as never, sender as never);
    expect(await executor.reconcileAttempt('a')).toBe('not_found');
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { detail: expect.objectContaining({ watchCheckedAt: expect.any(String) }) } }));
  });
});

describe('SendExecutor · plantilla y adjunto (B2)', () => {
  const snapshot = {
    approvalHash: 'h',
    mail: { body: 'texto renderizado', html: '<html>x</html>', mimeAttachments: [{ filename: 'CV_A.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') }], attachments: [] },
    approvedAttachments: [],
  };

  it('envía lo re-renderizado por el guard (HTML + texto + PDF), no el cuerpo guardado', async () => {
    const h = setup();
    h.guard.check.mockResolvedValue({ ...OK, snapshot });
    await h.executor.run('dr-1', { actor });
    const input = h.mailSender.send.mock.calls[0][0];
    expect(input).toMatchObject({ body: 'texto renderizado', html: '<html>x</html>', attachments: [] });
    expect(input.mimeAttachments).toHaveLength(1);
  });

  it('borrador clásico: sin html ni adjuntos MIME y con su cuerpo de siempre', async () => {
    const h = setup();
    await h.executor.run('dr-1', { actor });
    const input = h.mailSender.send.mock.calls[0][0];
    expect(input).toMatchObject({ body: 'b', attachments: [] });
    expect(input.html).toBeUndefined();
    expect(input.mimeAttachments).toBeUndefined();
  });

  it('tras enviar registra la evidencia del intento de candidatura con el id de Gmail, una vez', async () => {
    const h = setup();
    const packages = { recordEmailSentForDraft: vi.fn().mockResolvedValue(null) };
    const executor = new SendExecutor({ ...h.tx, $transaction: (fn: any) => fn(h.tx) } as never, h.guard as never, h.audit as never, h.applications as never, h.mailSender as never, packages as never);
    await executor.run('dr-1', { actor });
    expect(packages.recordEmailSentForDraft).toHaveBeenCalledTimes(1);
    expect(packages.recordEmailSentForDraft).toHaveBeenCalledWith('dr-1', 'm-1');
  });

  it('si falla el registro de la evidencia, el envío sigue siendo «sent»', async () => {
    const h = setup();
    const packages = { recordEmailSentForDraft: vi.fn().mockRejectedValue(new Error('db')) };
    const executor = new SendExecutor({ ...h.tx, $transaction: (fn: any) => fn(h.tx) } as never, h.guard as never, h.audit as never, h.applications as never, h.mailSender as never, packages as never);
    expect((await executor.run('dr-1', { actor })).kind).toBe('sent');
  });
});
