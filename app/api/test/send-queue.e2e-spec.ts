import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { MAIL_SENDER, MailSendError, type MailSender } from '../src/modules/communications/mail-sender.js';
import { SendQueueService } from '../src/modules/communications/send-queue.service.js';
import { nextSendTime } from '../src/modules/communications/business-hours.js';

// B1-S3 · cola de envíos diferidos contra Postgres real (DEC-028): 202 al superar
// un límite, worker que revalida y envía, caducidad en cola, reintentos y candado.
describe('Cola de envíos diferidos (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let queue: SendQueueService;
  const sent: string[] = [];
  // Comportamiento del próximo envío: undefined = ok; un código = MailSendError.
  const plan: (string | undefined)[] = [];
  const sender: MailSender = {
    send: async (input) => {
      if (input.messageId) messageIds.push(input.messageId);
      const next = plan.shift();
      if (next) throw new MailSendError(next as never, `fallo ${next}`);
      sent.push(input.recipientChannelId);
      return { providerMessageId: `test-${sent.length}` };
    },
  };
  // Qué devuelve la búsqueda en Enviados (conciliación): null = no aparece.
  let foundInSent: { providerMessageId: string } | null = null;
  const messageIds: string[] = [];
  sender.findSent = async () => foundInSent;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const HOUR = 60 * 60 * 1000;

  let opportunityId: string;
  let companyId: string;
  let seq = 0;

  async function cleanup() {
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.doNotContact.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.systemSettings.deleteMany();
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER)
      .useValue(sender)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    queue = app.get(SendQueueService);
    await cleanup();

    const company = await http().post('/companies').set('x-client-key', webKey()).send({ name: 'Queue Co', domain: 'queue-co.example' }).expect(201);
    companyId = company.body.id;
    const source = await http().post('/sources').set('x-client-key', webKey()).send({ name: 'Queue Source', path: 'PORTAL', access: 'API' }).expect(201);
    const opportunity = await http()
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({ sourceId: source.body.id, company: { name: 'Queue Co', domain: 'queue-co.example' }, title: 'Backend Engineer', originalUrl: 'https://queue-co.example/jobs/1' })
      .expect(201);
    opportunityId = opportunity.body.id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  beforeEach(async () => {
    sent.length = 0;
    plan.length = 0;
    foundInSent = null;
    messageIds.length = 0;
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.doNotContact.deleteMany();
    await prisma.systemSettings.deleteMany();
  });

  async function approvedDraft(email: string) {
    seq += 1;
    const channel = await http().post(`/companies/${companyId}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: email }).expect(201);
    const draft = await http()
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId: channel.body.id, subject: `Asunto ${seq}`, body: `Hola, mensaje ${seq}.` })
      .expect(201);
    const approval = await http().post('/approvals').set('x-client-key', webKey()).send({ draftId: draft.body.id, channel: 'DASHBOARD' }).expect(201);
    return { draftId: draft.body.id as string, approvalId: approval.body.id as string };
  }

  const setLimits = (sendLimits: Record<string, unknown>) => http().put('/system-settings').set('x-client-key', webKey()).send({ sendLimits }).expect(200);
  const sendReq = (draftId: string) => http().post(`/communications/send/${draftId}`).set('x-client-key', webKey());
  const row = (draftId: string) => prisma.queuedSend.findUniqueOrThrow({ where: { draftId } });
  const approval = (id: string) => prisma.outreachApproval.findUniqueOrThrow({ where: { id } });

  // Deja el límite diario agotado con un primer contacto enviado y encola `d2`.
  async function queuedByDailyLimit(emailA: string, emailB: string) {
    await setLimits({ perDay: 1, domainCooldownDays: 0 });
    const a = await approvedDraft(emailA);
    const b = await approvedDraft(emailB);
    await sendReq(a.draftId).expect(201);
    const res = await sendReq(b.draftId).expect(202);
    return { a, b, res };
  }

  describe('encolar (AC5)', () => {
    it('202 con queuedUntil dentro del horario laboral, notificación, auditoría y una sola fila por borrador', async () => {
      const { b, res } = await queuedByDailyLimit('a@q-one.example', 'b@q-two.example');
      expect(res.body).toMatchObject({ status: 'QUEUED', reason: 'rate_limited_daily' });
      const until = new Date(res.body.queuedUntil);
      expect(until.getTime()).toBeGreaterThan(Date.now());
      expect(nextSendTime(until).getTime()).toBe(until.getTime()); // L-V 09-18 Madrid
      expect(sent).toHaveLength(1);

      const r = await row(b.draftId);
      expect(r).toMatchObject({ status: 'QUEUED', approvalId: b.approvalId, attempts: 0, approvalConsumed: false });
      expect((await approval(b.approvalId)).usedAt).toBeNull();

      const notes = await prisma.notification.findMany({ where: { kind: 'SEND_QUEUE', entityId: b.draftId } });
      expect(notes).toHaveLength(1);
      expect(notes[0].title).toMatch(/^Correo en cola: sale el /);
      const audit = await prisma.auditEvent.findFirst({ where: { entityId: b.draftId, action: 'communication.queued' } });
      expect(audit?.after).toMatchObject({ reason: 'rate_limited_daily', queueId: r.id });

      // Reintentar el envío no lo encola dos veces ni duplica el aviso.
      const again = await sendReq(b.draftId).expect(202);
      expect(again.body.queueId).toBe(r.id);
      expect(await prisma.queuedSend.count({ where: { draftId: b.draftId } })).toBe(1);
      expect(await prisma.notification.count({ where: { kind: 'SEND_QUEUE', entityId: b.draftId } })).toBe(1);
    });

    it('GET /communications/queue lista la cola con destinatario y asunto', async () => {
      const { b } = await queuedByDailyLimit('a@list-one.example', 'b@list-two.example');
      const list = await http().get('/communications/queue').set('x-client-key', webKey()).expect(200);
      expect(list.body).toEqual([expect.objectContaining({ draftId: b.draftId, status: 'QUEUED', recipient: 'b@list-two.example', reason: 'rate_limited_daily' })]);
      await http().get('/communications/queue?status=NOPE').set('x-client-key', webKey()).expect(400);
    });

    it('cancelar: solo la persona (web); queda CANCELLED y auditado; no se puede cancelar dos veces', async () => {
      const { b } = await queuedByDailyLimit('a@cancel-one.example', 'b@cancel-two.example');
      const id = (await row(b.draftId)).id;
      await http().post(`/communications/queue/${id}/cancel`).set('x-client-key', pluginKey()).expect(403);
      await http().post(`/communications/queue/${id}/cancel`).set('x-client-key', webKey()).expect(201);
      expect(await row(b.draftId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'cancelled_by_person' });
      expect(await prisma.auditEvent.count({ where: { entityId: b.draftId, action: 'communication.queue_cancelled' } })).toBe(1);
      await http().post(`/communications/queue/${id}/cancel`).set('x-client-key', webKey()).expect(409);
      await http().post('/communications/queue/00000000-0000-4000-8000-000000000000/cancel').set('x-client-key', webKey()).expect(404);
      // Lo cancelado no sale aunque venza.
      await queue.processDue(new Date(Date.now() + 10 * 24 * HOUR));
      expect(sent).toHaveLength(1);
    });
  });

  describe('worker', () => {
    it('antes de notBefore no hace nada; al vencer revalida, envía con la misma aprobación y notifica «Correo enviado»', async () => {
      const { b } = await queuedByDailyLimit('a@w-one.example', 'b@w-two.example');
      const { notBefore } = await row(b.draftId);

      expect(await queue.processDue(new Date(notBefore.getTime() - 1000))).toMatchObject({ sent: 0 });
      expect(sent).toHaveLength(1);

      expect(await queue.processDue(notBefore)).toMatchObject({ sent: 1 });
      expect(sent).toHaveLength(2);
      expect(await row(b.draftId)).toMatchObject({ status: 'SENT' });
      expect((await approval(b.approvalId)).usedAt).not.toBeNull();
      expect(await prisma.communicationEvent.count({ where: { draftId: b.draftId, type: 'SENT' } })).toBe(1);
      expect(await prisma.notification.count({ where: { title: 'Correo enviado', entityId: b.draftId } })).toBe(1);
      // Ya no está pendiente: otra pasada no reenvía.
      await queue.processDue(new Date(notBefore.getTime() + HOUR));
      expect(sent).toHaveLength(2);
    });

    it('si vuelve a dar límite, re-encola con nuevo notBefore laboral (no cancela ni envía)', async () => {
      const { a, b } = await queuedByDailyLimit('a@rq-one.example', 'b@rq-two.example');
      const first = await row(b.draftId);
      // Otro primer contacto ya salió ese mismo día local: el límite sigue ahí.
      await prisma.communicationEvent.create({
        data: { draftId: a.draftId, type: 'SENT', occurredAt: first.notBefore, detail: { firstContact: true, recipientDomain: 'otro.example' } },
      });
      expect(await queue.processDue(first.notBefore)).toMatchObject({ requeued: 1, sent: 0 });
      const after = await row(b.draftId);
      expect(after.status).toBe('QUEUED');
      expect(after.notBefore.getTime()).toBeGreaterThan(first.notBefore.getTime());
      expect(nextSendTime(after.notBefore).getTime()).toBe(after.notBefore.getTime());
      expect(sent).toHaveLength(1);
    });

    it('otro bloqueo (destinatario añadido a no contactar) cancela con su motivo y notifica; la aprobación sigue sin gastar', async () => {
      const { b } = await queuedByDailyLimit('a@dnc-one.example', 'b@dnc-two.example');
      await http().post('/do-not-contact').set('x-client-key', webKey()).send({ value: 'b@dnc-two.example', reason: 'MANUAL' }).expect(201);
      const { notBefore } = await row(b.draftId);
      expect(await queue.processDue(notBefore)).toMatchObject({ cancelled: 1 });
      expect(await row(b.draftId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'do_not_contact' });
      expect(sent).toHaveLength(1);
      expect((await approval(b.approvalId)).usedAt).toBeNull();
      expect(await prisma.notification.count({ where: { title: 'Correo en cola cancelado', entityId: b.draftId } })).toBe(1);
    });

    it('contenido cambiado tras encolar: cancela con content_changed', async () => {
      const { b } = await queuedByDailyLimit('a@cc-one.example', 'b@cc-two.example');
      await prisma.outreachDraft.update({ where: { id: b.draftId }, data: { body: 'Cuerpo distinto' } });
      const { notBefore } = await row(b.draftId);
      await queue.processDue(notBefore);
      expect(await row(b.draftId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'content_changed' });
      expect(sent).toHaveLength(1);
    });

    it('caducidad en cola: la aprobación de 24 h sigue valiendo hasta 72 h desde el encolado; pasado el tope se cancela y avisa', async () => {
      const { b } = await queuedByDailyLimit('a@cap-one.example', 'b@cap-two.example');
      await setLimits({ perDay: 50, domainCooldownDays: 0 });
      const now = new Date();
      // Encolado hace 30 h, aprobación caducada hace 6 h -> sigue valiendo.
      await prisma.queuedSend.update({ where: { draftId: b.draftId }, data: { queuedAt: new Date(now.getTime() - 30 * HOUR), notBefore: new Date(now.getTime() - 1000) } });
      await prisma.outreachApproval.update({ where: { id: b.approvalId }, data: { expiresAt: new Date(now.getTime() - 6 * HOUR) } });
      expect(await queue.processDue(now)).toMatchObject({ sent: 1 });
      expect(await row(b.draftId)).toMatchObject({ status: 'SENT' });

      // Otro encolado hace 80 h: pasa el tope.
      const c = await approvedDraft('c@cap-three.example');
      await setLimits({ perDay: 1, domainCooldownDays: 0 });
      await sendReq(c.draftId).expect(202);
      await setLimits({ perDay: 50, domainCooldownDays: 0 });
      await prisma.queuedSend.update({ where: { draftId: c.draftId }, data: { queuedAt: new Date(now.getTime() - 80 * HOUR), notBefore: new Date(now.getTime() - 1000) } });
      await prisma.outreachApproval.update({ where: { id: c.approvalId }, data: { expiresAt: new Date(now.getTime() - 56 * HOUR) } });
      expect(await queue.processDue(now)).toMatchObject({ cancelled: 1 });
      expect(await row(c.draftId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'no_valid_approval' });
      expect(sent).toHaveLength(2);
      const note = await prisma.notification.findFirst({ where: { title: 'Correo en cola cancelado', entityId: c.draftId } });
      expect(note?.body).toMatch(/vuelve a aprobar/);
    });
  });

  describe('resultado desconocido', () => {
    it('un encolado que quedó «enviando» sin resultado nunca se reenvía: UNKNOWN_OUTCOME y aviso para comprobar en Gmail', async () => {
      const { b } = await queuedByDailyLimit('a@unk-one.example', 'b@unk-two.example');
      const { notBefore } = await row(b.draftId);
      await prisma.queuedSend.update({ where: { draftId: b.draftId }, data: { sendingAt: new Date(notBefore.getTime() - 60_000) } });
      expect(await queue.processDue(notBefore)).toMatchObject({ unknown: 1, sent: 0 });
      expect(await row(b.draftId)).toMatchObject({ status: 'UNKNOWN_OUTCOME' });
      expect(sent).toHaveLength(1);
      expect((await approval(b.approvalId)).usedAt).toBeNull();
      const note = await prisma.notification.findFirst({ where: { entityId: b.draftId, title: 'Correo en cola: resultado desconocido' } });
      expect(note?.body).toMatch(/Gmail/);
      await queue.processDue(new Date(notBefore.getTime() + 24 * HOUR));
      expect(sent).toHaveLength(1);
    });

    it('la reserva del envío cuenta para los límites aunque Gmail no haya respondido', async () => {
      await setLimits({ perDay: 1, domainCooldownDays: 0 });
      const a = await approvedDraft('a@resv-one.example');
      const b = await approvedDraft('b@resv-two.example');
      await prisma.communicationEvent.create({
        data: { draftId: a.draftId, type: 'SEND_ATTEMPT', detail: { reserved: true, firstContact: true, recipientDomain: 'resv-one.example' } },
      });
      await sendReq(b.draftId).expect(202);
      expect(sent).toHaveLength(0);
    });
  });

  describe('resultado desconocido: 502, resolución por la persona y conciliación', () => {
    const attemptOf = (draftId: string) =>
      prisma.communicationEvent.findFirstOrThrow({ where: { draftId, type: 'SEND_ATTEMPT' }, orderBy: { occurredAt: 'desc' } });

    it('send() con error ambiguo: 502 controlado con attemptId, aviso CRITICAL, sin reintento ni cola; la reserva sigue contando', async () => {
      await setLimits({ perDay: 1, domainCooldownDays: 0 });
      const a = await approvedDraft('a@amb-one.example');
      const b = await approvedDraft('b@amb-two.example');
      plan.push('OUTCOME_UNKNOWN');
      const res = await sendReq(a.draftId).expect(502);
      expect(res.body).toMatchObject({ reason: 'send_outcome_unknown', attemptId: expect.any(String) });
      expect(await prisma.queuedSend.count({ where: { draftId: a.draftId } })).toBe(0);
      const note = await prisma.notification.findFirst({ where: { entityId: a.draftId, title: 'Correo: resultado desconocido' } });
      expect(note?.severity).toBe('CRITICAL');
      expect((await attemptOf(a.draftId)).detail).toMatchObject({ reserved: true, messageId: messageIds[0] });
      await sendReq(a.draftId).expect(403); // la aprobación ya se gastó: no hay reenvío
      expect(sent).toHaveLength(0);
      // La reserva ocupa el cupo diario aunque no sepamos si salió.
      await sendReq(b.draftId).expect(202);
    });

    it('resolve: solo web; NOT_SENT libera la reserva (deja de contar) y SENT registra el envío', async () => {
      await setLimits({ perDay: 1, domainCooldownDays: 0 });
      const a = await approvedDraft('a@res-one.example');
      const b = await approvedDraft('b@res-two.example');
      plan.push('OUTCOME_UNKNOWN');
      const attemptId = (await sendReq(a.draftId).expect(502)).body.attemptId as string;
      const url = `/communications/attempts/${attemptId}/resolve`;
      await http().post(url).set('x-client-key', pluginKey()).send({ outcome: 'NOT_SENT' }).expect(403);
      await http().post(url).set('x-client-key', webKey()).send({ outcome: 'MAYBE' }).expect(400);
      await http().post(url).set('x-client-key', webKey()).send({ outcome: 'NOT_SENT' }).expect(201);
      expect((await attemptOf(a.draftId)).detail).toMatchObject({ reserved: false });
      expect(await prisma.auditEvent.count({ where: { entityId: a.draftId, action: 'communication.attempt_resolved' } })).toBe(1);
      await http().post(url).set('x-client-key', webKey()).send({ outcome: 'SENT' }).expect(409);
      await sendReq(b.draftId).expect(201); // el cupo quedó libre

      const c = await approvedDraft('c@res-three.example');
      await setLimits({ perDay: 50, domainCooldownDays: 0 });
      plan.push('OUTCOME_UNKNOWN');
      const id2 = (await sendReq(c.draftId).expect(502)).body.attemptId as string;
      await http().post(`/communications/attempts/${id2}/resolve`).set('x-client-key', webKey()).send({ outcome: 'SENT' }).expect(201);
      expect(await prisma.communicationEvent.count({ where: { draftId: c.draftId, type: 'SENT' } })).toBe(1);
    });

    it('NOT_SENT consulta antes a Gmail: aparece → 409 actually_sent y SENT; Gmail caído → 503 sin liberar; «no aparece» → libera y vigila', async () => {
      await setLimits({ perDay: 1, domainCooldownDays: 0 });
      const a = await approvedDraft('a@ns-one.example');
      plan.push('OUTCOME_UNKNOWN');
      const id = (await sendReq(a.draftId).expect(502)).body.attemptId as string;
      const url = `/communications/attempts/${id}/resolve`;
      const notSent = () => http().post(url).set('x-client-key', webKey()).send({ outcome: 'NOT_SENT' });

      const original = sender.findSent;
      sender.findSent = async () => { throw new Error('gmail down'); };
      await notSent().expect(503);
      expect((await attemptOf(a.draftId)).detail).toMatchObject({ reserved: true });
      sender.findSent = original;

      foundInSent = { providerMessageId: 'gm-yes' };
      const res = await notSent().expect(409);
      expect(res.body.reason).toBe('actually_sent');
      expect(await prisma.communicationEvent.count({ where: { draftId: a.draftId, type: 'SENT' } })).toBe(1);

      // «No aparece»: otro intento, se libera y queda en vigilancia; si aparece tarde, SENT tardío + aviso.
      foundInSent = null;
      const b = await approvedDraft('b@ns-two.example');
      await setLimits({ perDay: 50, domainCooldownDays: 0 });
      plan.push('OUTCOME_UNKNOWN');
      const id2 = (await sendReq(b.draftId).expect(502)).body.attemptId as string;
      await http().post(`/communications/attempts/${id2}/resolve`).set('x-client-key', webKey()).send({ outcome: 'NOT_SENT' }).expect(201);
      expect((await attemptOf(b.draftId)).detail).toMatchObject({ reserved: false, watch: true });
      await prisma.communicationEvent.update({ where: { id: id2 }, data: { occurredAt: new Date(Date.now() - 2 * 60_000) } });
      foundInSent = { providerMessageId: 'gm-late' };
      expect(await queue.reconcilePending()).toMatchObject({ reconciled: 1 });
      expect(await prisma.communicationEvent.count({ where: { draftId: b.draftId, type: 'SENT' } })).toBe(1);
      expect(await prisma.notification.count({ where: { entityId: b.draftId, title: 'Un correo marcado como no enviado sí salió' } })).toBe(1);
      // Ya duplicado para el guard
      await sendReq(b.draftId).expect(403);
    });

    it('vigilancia (B1-S4): se consulta como mucho cada 30 min; un SENT tardío sobre una fila re-encolada la deja CANCELLED sent_via_other_path; caducada se apaga', async () => {
      await setLimits({ perDay: 50, domainCooldownDays: 0 });
      const b = await approvedDraft('b@watch-one.example');
      plan.push('OUTCOME_UNKNOWN');
      const id = (await sendReq(b.draftId).expect(502)).body.attemptId as string;
      await http().post(`/communications/attempts/${id}/resolve`).set('x-client-key', webKey()).send({ outcome: 'NOT_SENT' }).expect(201);
      await prisma.communicationEvent.update({ where: { id }, data: { occurredAt: new Date(Date.now() - 2 * 60_000) } });
      let lookups = 0;
      const original = sender.findSent;
      sender.findSent = async () => { lookups += 1; return foundInSent; };

      const t0 = new Date();
      expect(await queue.reconcilePending(t0)).toMatchObject({ checked: 1, reconciled: 0 });
      expect(lookups).toBe(1);
      expect((await attemptOf(b.draftId)).detail).toMatchObject({ watch: true, watchCheckedAt: expect.any(String) });
      // Inmediatamente después, y a los 29 min, no se vuelve a consultar; a los 31 min sí.
      expect(await queue.reconcilePending(new Date(t0.getTime() + 60_000))).toMatchObject({ checked: 0 });
      expect(await queue.reconcilePending(new Date(t0.getTime() + 29 * 60_000))).toMatchObject({ checked: 0 });
      expect(lookups).toBe(1);
      expect(await queue.reconcilePending(new Date(t0.getTime() + 31 * 60_000))).toMatchObject({ checked: 1 });
      expect(lookups).toBe(2);

      // El borrador se re-encoló y luego aparece en Enviados: la fila nueva no se marca SENT.
      await prisma.queuedSend.create({
        data: { draftId: b.draftId, status: 'QUEUED', notBefore: new Date(Date.now() + HOUR), reason: 'rate_limited_daily', approvalId: b.approvalId, queuedAt: new Date() },
      });
      foundInSent = { providerMessageId: 'gm-tarde' };
      expect(await queue.reconcilePending(new Date(t0.getTime() + 62 * 60_000))).toMatchObject({ reconciled: 1 });
      expect(await row(b.draftId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'sent_via_other_path' });
      expect(await prisma.communicationEvent.count({ where: { draftId: b.draftId, type: 'SENT' } })).toBe(1);

      // Vigilancia caducada: watch=false y ya no cuenta.
      foundInSent = null;
      const c = await approvedDraft('c@watch-two.example');
      plan.push('OUTCOME_UNKNOWN');
      const id2 = (await sendReq(c.draftId).expect(502)).body.attemptId as string;
      await http().post(`/communications/attempts/${id2}/resolve`).set('x-client-key', webKey()).send({ outcome: 'NOT_SENT' }).expect(201);
      const ev = await prisma.communicationEvent.findUniqueOrThrow({ where: { id: id2 } });
      await prisma.communicationEvent.update({
        where: { id: id2 },
        data: { occurredAt: new Date(Date.now() - 2 * 60_000), detail: { ...(ev.detail as object), watchUntil: new Date(Date.now() - 1000).toISOString() } },
      });
      const before = lookups;
      expect(await queue.reconcilePending()).toMatchObject({ checked: 0 });
      expect(lookups).toBe(before);
      expect((await attemptOf(c.draftId)).detail).toMatchObject({ watch: false });
      sender.findSent = original;
    });

    it('cola: error ambiguo → UNKNOWN_OUTCOME sin reenvío; si luego aparece en Enviados (Message-ID) la conciliación lo cierra como SENT', async () => {
      const { b } = await queuedByDailyLimit('a@rec-one.example', 'b@rec-two.example');
      const { notBefore } = await row(b.draftId);
      plan.push('OUTCOME_UNKNOWN');
      expect(await queue.processDue(notBefore)).toMatchObject({ unknown: 1 });
      expect(await row(b.draftId)).toMatchObject({ status: 'UNKNOWN_OUTCOME' });
      const list = await http().get('/communications/queue?status=UNKNOWN_OUTCOME').set('x-client-key', webKey()).expect(200);
      expect(list.body[0].attemptId).toBe((await attemptOf(b.draftId)).id);

      // Aún no hay antigüedad mínima ni aparece: sigue desconocido.
      expect(await queue.reconcilePending(new Date(notBefore.getTime() + 2 * 60_000))).toMatchObject({ reconciled: 0 });
      foundInSent = { providerMessageId: 'gm-found' };
      await prisma.communicationEvent.updateMany({ where: { draftId: b.draftId, type: 'SEND_ATTEMPT', detail: { path: ['reserved'], equals: true } }, data: { occurredAt: new Date(Date.now() - 2 * 60_000) } });
      expect(await queue.reconcilePending()).toMatchObject({ reconciled: 1 });
      expect(await row(b.draftId)).toMatchObject({ status: 'SENT' });
      expect(await prisma.communicationEvent.count({ where: { draftId: b.draftId, type: 'SENT' } })).toBe(1);
      expect(sent).toHaveLength(1); // el envío de `a`; el de `b` no se repitió
    });
  });

  describe('fallos del proveedor (Gmail)', () => {
    it('error transitorio en send(): no se pierde, 202 y el worker reintenta con la misma aprobación', async () => {
      const d = await approvedDraft('a@retry-one.example');
      plan.push('PROVIDER_ERROR');
      const res = await sendReq(d.draftId).expect(202);
      expect(res.body).toMatchObject({ status: 'QUEUED', reason: 'provider_error' });
      expect(await row(d.draftId)).toMatchObject({ status: 'QUEUED', attempts: 1, approvalConsumed: true, approvalId: d.approvalId });
      expect((await approval(d.approvalId)).usedAt).not.toBeNull();
      expect(await prisma.communicationEvent.count({ where: { draftId: d.draftId, type: 'ERROR' } })).toBe(1);

      const { notBefore } = await row(d.draftId);
      expect(await queue.processDue(notBefore)).toMatchObject({ sent: 1 });
      expect(await row(d.draftId)).toMatchObject({ status: 'SENT' });
      expect(sent).toHaveLength(1);
      expect(await prisma.communicationEvent.count({ where: { draftId: d.draftId, type: 'SENT' } })).toBe(1);
    });

    it('3 fallos transitorios seguidos (máx. 3 intentos con backoff): se cancela y se notifica', async () => {
      const d = await approvedDraft('a@retry-three.example');
      plan.push('PROVIDER_ERROR', 'PROVIDER_ERROR', 'PROVIDER_ERROR');
      await sendReq(d.draftId).expect(202);
      const r1 = await row(d.draftId);
      expect(await queue.processDue(r1.notBefore)).toMatchObject({ retried: 1 });
      const r2 = await row(d.draftId);
      expect(r2.attempts).toBe(2);
      expect(r2.notBefore.getTime() - r1.notBefore.getTime()).toBeGreaterThan(0);
      expect(await queue.processDue(r2.notBefore)).toMatchObject({ cancelled: 1 });
      expect(await row(d.draftId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'retries_exhausted', attempts: 3 });
      expect(sent).toHaveLength(0);
      expect(await prisma.notification.count({ where: { title: 'Correo en cola cancelado', entityId: d.draftId } })).toBe(1);
    });

    it('error definitivo (cuenta revocada) en send(): no se encola ni reintenta', async () => {
      const d = await approvedDraft('a@revoked.example');
      plan.push('ACCOUNT_REVOKED');
      await sendReq(d.draftId).expect(409);
      expect(await prisma.queuedSend.count({ where: { draftId: d.draftId } })).toBe(0);
    });
  });

  describe('candado de envíos', () => {
    it('dos envíos simultáneos con perDay=1: uno sale (201) y el otro queda en cola (202); nunca dos', async () => {
      await setLimits({ perDay: 1, domainCooldownDays: 0 });
      const a = await approvedDraft('a@race-one.example');
      const b = await approvedDraft('b@race-two.example');
      const [ra, rb] = await Promise.all([sendReq(a.draftId), sendReq(b.draftId)]);
      expect([ra.status, rb.status].sort()).toEqual([201, 202]);
      expect(sent).toHaveLength(1);
      expect(await prisma.communicationEvent.count({ where: { type: 'SENT' } })).toBe(1);
    });

    it('seis envíos simultáneos con perDay=2 al mismo tiempo: salen exactamente 2', async () => {
      await setLimits({ perDay: 2, domainCooldownDays: 0 });
      const drafts = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => approvedDraft(`p${i}@race-many.example`)));
      const res = await Promise.all(drafts.map((d) => sendReq(d.draftId)));
      expect(res.filter((r) => r.status === 201)).toHaveLength(2);
      expect(res.filter((r) => r.status === 202)).toHaveLength(4);
      expect(sent).toHaveLength(2);
    });
  });
});
