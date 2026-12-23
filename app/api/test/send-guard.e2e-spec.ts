import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { MAIL_SENDER, type MailSender } from '../src/modules/communications/mail-sender.js';

// B1-S2 · SendGuard contra Postgres real (DEC-028): send() y verify() bloquean
// sin gastar la aprobación; límites de envío editables y auditados.
describe('SendGuard (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sent: string[] = [];
  const sender: MailSender = {
    send: (input) => {
      sent.push(input.recipientChannelId);
      return Promise.resolve({ providerMessageId: `test-${sent.length}` });
    },
  };
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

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
    await cleanup();

    const company = await http()
      .post('/companies')
      .set('x-client-key', webKey())
      .send({ name: 'Guard Co', domain: 'guard-co.example' })
      .expect(201);
    companyId = company.body.id;
    const source = await http()
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'Guard Source', path: 'PORTAL', access: 'API' })
      .expect(201);
    const opportunity = await http()
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({
        sourceId: source.body.id,
        company: { name: 'Guard Co', domain: 'guard-co.example' },
        title: 'Backend Engineer',
        originalUrl: 'https://guard-co.example/jobs/1',
      })
      .expect(201);
    opportunityId = opportunity.body.id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  // Cada caso parte de cero envíos previos y de los límites por defecto.
  beforeEach(async () => {
    sent.length = 0;
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.systemSettings.deleteMany();
  });

  // Borrador aprobado a email@dominio; devuelve ids y los datos del verify.
  async function approvedDraft(email: string) {
    seq += 1;
    const channel = await http()
      .post(`/companies/${companyId}/contacts`)
      .set('x-client-key', webKey())
      .send({ type: 'EMAIL', value: email })
      .expect(201);
    const subject = `Asunto ${seq}`;
    const body = `Hola, mensaje ${seq}.`;
    const draft = await http()
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId: channel.body.id, subject, body })
      .expect(201);
    const approval = await http()
      .post('/approvals')
      .set('x-client-key', webKey())
      .send({ draftId: draft.body.id, channel: 'DASHBOARD' })
      .expect(201);
    return { draftId: draft.body.id as string, approvalId: approval.body.id as string, channelId: channel.body.id as string, verifyBody: { to: email, subject, body: draft.body.body as string } };
  }

  const approvalUsed = async (id: string) => (await prisma.outreachApproval.findUniqueOrThrow({ where: { id } })).usedAt !== null;
  const setLimits = (sendLimits: Record<string, unknown>) =>
    http().put('/system-settings').set('x-client-key', webKey()).send({ sendLimits }).expect(200);

  describe('lista de no contactar (AC2)', () => {
    it('send() devuelve 403 do_not_contact, audita el motivo y NO gasta la aprobación; al quitar la entrada la misma aprobación sirve', async () => {
      const d = await approvedDraft('ana@blocked-co.example');
      const entry = await http()
        .post('/do-not-contact')
        .set('x-client-key', webKey())
        .send({ value: 'blocked-co.example', reason: 'MANUAL' })
        .expect(201);

      const res = await http().post(`/communications/send/${d.draftId}`).set('x-client-key', webKey()).expect(403);
      expect(res.body.reason).toBe('do_not_contact');
      expect(sent).toHaveLength(0);
      expect(await approvalUsed(d.approvalId)).toBe(false);
      const audit = await prisma.auditEvent.findFirst({ where: { entityId: d.draftId, action: 'communication.send_rejected' } });
      expect(audit?.after).toMatchObject({ reason: 'do_not_contact' });
      const events = await prisma.communicationEvent.findMany({ where: { draftId: d.draftId } });
      expect(events.map((e) => e.detail)).toEqual([expect.objectContaining({ rejected: true, reason: 'do_not_contact' })]);

      await http().delete(`/do-not-contact/${entry.body.id}`).set('x-client-key', webKey()).expect(200);
      await http().post(`/communications/send/${d.draftId}`).set('x-client-key', webKey()).expect(201);
      expect(sent).toHaveLength(1);
      expect(await approvalUsed(d.approvalId)).toBe(true);
    });

    it('verify() (plugin/MCP) devuelve allowed:false do_not_contact, audita y no gasta la aprobación', async () => {
      const d = await approvedDraft('bob@blocked-mcp.example');
      await http().post('/do-not-contact').set('x-client-key', webKey()).send({ value: 'bob@blocked-mcp.example', reason: 'UNSUBSCRIBE' }).expect(201);

      const probe = await http().post('/approvals/verify').set('x-client-key', pluginKey()).send({ ...d.verifyBody, consume: false }).expect(200);
      expect(probe.body).toMatchObject({ allowed: false, reason: 'do_not_contact', draftId: d.draftId });
      const res = await http().post('/approvals/verify').set('x-client-key', pluginKey()).send({ ...d.verifyBody, consume: true }).expect(200);
      expect(res.body).toMatchObject({ allowed: false, reason: 'do_not_contact' });
      expect(await approvalUsed(d.approvalId)).toBe(false);
      const audit = await prisma.auditEvent.findFirst({ where: { entityId: d.draftId, action: 'communication.mcp_send_blocked' } });
      expect(audit?.after).toMatchObject({ reason: 'do_not_contact' });
    });
  });

  describe('límites (AC3, AC4)', () => {
    it('perDay: el primer contacto por encima del límite diario NO falla: 202 en cola (rate_limited_daily), sin gastar la aprobación', async () => {
      await setLimits({ perDay: 1, domainCooldownDays: 3 });
      const first = await approvedDraft('a@daily-one.example');
      const second = await approvedDraft('b@daily-two.example');
      await http().post(`/communications/send/${first.draftId}`).set('x-client-key', webKey()).expect(201);

      const res = await http().post(`/communications/send/${second.draftId}`).set('x-client-key', webKey()).expect(202);
      expect(res.body).toMatchObject({ status: 'QUEUED', reason: 'rate_limited_daily' });
      expect(new Date(res.body.queuedUntil).getTime()).toBeGreaterThan(Date.now());
      expect(await approvalUsed(second.approvalId)).toBe(false);
      expect(sent).toHaveLength(1);

      // También por la ruta del plugin.
      const v = await http().post('/approvals/verify').set('x-client-key', pluginKey()).send({ ...second.verifyBody, consume: true }).expect(200);
      expect(v.body).toMatchObject({ allowed: false, reason: 'rate_limited_daily' });
      expect(typeof v.body.retryAfter).toBe('string');
      expect(await approvalUsed(second.approvalId)).toBe(false);

      // Subir el límite desbloquea la misma aprobación.
      await setLimits({ perDay: 5 });
      await http().post(`/communications/send/${second.draftId}`).set('x-client-key', webKey()).expect(201);
    });

    it('domainCooldownDays: un segundo primer contacto al mismo dominio queda en cola (202 rate_limited_domain)', async () => {
      await setLimits({ perDay: 20, domainCooldownDays: 3 });
      const first = await approvedDraft('a@same-domain.example');
      const second = await approvedDraft('b@same-domain.example');
      await http().post(`/communications/send/${first.draftId}`).set('x-client-key', webKey()).expect(201);

      const res = await http().post(`/communications/send/${second.draftId}`).set('x-client-key', webKey()).expect(202);
      expect(res.body).toMatchObject({ status: 'QUEUED', reason: 'rate_limited_domain' });
      expect(await approvalUsed(second.approvalId)).toBe(false);
    });

    it('un envío al mismo destinatario que ya recibió un correo no es primer contacto: no cuenta ni se limita', async () => {
      await setLimits({ perDay: 1, domainCooldownDays: 3 });
      const first = await approvedDraft('a@thread.example');
      await http().post(`/communications/send/${first.draftId}`).set('x-client-key', webKey()).expect(201);

      // Otro borrador al mismo destinatario (seguimiento en el hilo): pasa aunque perDay=1 ya esté agotado.
      seq += 1;
      const followUp = await http()
        .post('/drafts')
        .set('x-client-key', webKey())
        .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId: first.channelId, subject: 'Seguimiento', body: `Seguimiento ${seq}` })
        .expect(201);
      await http().post('/approvals').set('x-client-key', webKey()).send({ draftId: followUp.body.id, channel: 'DASHBOARD' }).expect(201);
      await http().post(`/communications/send/${followUp.body.id}`).set('x-client-key', webKey()).expect(201);
      const events = await prisma.communicationEvent.findMany({ where: { draftId: followUp.body.id, type: 'SENT' } });
      expect(events[0].detail).toMatchObject({ firstContact: false });
    });
  });

  describe('revalidación (AC12)', () => {
    it('un envío idéntico ya enviado (mismo destinatario, contenido y oferta) se bloquea con already_sent y no gasta la aprobación', async () => {
      const d = await approvedDraft('a@dup.example');
      await http().post(`/communications/send/${d.draftId}`).set('x-client-key', webKey()).expect(201);
      // Nueva aprobación sobre el mismo borrador ya enviado.
      const again = await http().post('/approvals').set('x-client-key', webKey()).send({ draftId: d.draftId, channel: 'DASHBOARD' }).expect(201);
      const res = await http().post(`/communications/send/${d.draftId}`).set('x-client-key', webKey()).expect(409);
      expect(res.body.reason).toBe('already_sent');
      expect(await approvalUsed(again.body.id)).toBe(false);
    });

    it('oferta desactualizada (RULE-006): 409 offer_outdated sin gastar la aprobación', async () => {
      const d = await approvedDraft('a@stale.example');
      await prisma.jobOpportunity.update({ where: { id: opportunityId }, data: { lifecycle: 'OUTDATED', certainty: 'OUTDATED' } });
      try {
        const res = await http().post(`/communications/send/${d.draftId}`).set('x-client-key', webKey()).expect(409);
        expect(res.body.reason).toBe('offer_outdated');
        expect(await approvalUsed(d.approvalId)).toBe(false);
      } finally {
        await prisma.jobOpportunity.update({ where: { id: opportunityId }, data: { lifecycle: 'VERIFIED_ACTIVE', certainty: 'VERIFIED_VACANCY' } });
      }
    });
  });

  describe('sendLimits en Configuración (AC6)', () => {
    it('por defecto: 20/día, 3 días, línea de baja y zona America/Caracas', async () => {
      const res = await http().get('/system-settings').set('x-client-key', webKey()).expect(200);
      expect(res.body.sendLimits).toMatchObject({ perDay: 20, domainCooldownDays: 3, timezone: 'America/Caracas' });
      expect(res.body.sendLimits.unsubscribeLine).toEqual(expect.any(String));
    });

    it('PUT los edita, valida con zod y deja auditoría; el plugin no puede', async () => {
      const ok = await http().put('/system-settings').set('x-client-key', webKey()).send({ sendLimits: { perDay: 12, unsubscribeLine: 'Responde BAJA para no recibir más.' } }).expect(200);
      expect(ok.body.sendLimits).toMatchObject({ perDay: 12, domainCooldownDays: 3, unsubscribeLine: 'Responde BAJA para no recibir más.' });
      const audit = await prisma.auditEvent.findFirst({ where: { action: 'system_settings.updated' }, orderBy: { occurredAt: 'desc' } });
      expect(audit?.after).toMatchObject({ sendLimits: { perDay: 12 } });
      expect(audit?.before).toMatchObject({ sendLimits: { perDay: 20 } });

      await http().put('/system-settings').set('x-client-key', webKey()).send({ sendLimits: { perDay: 0 } }).expect(400);
      await http().put('/system-settings').set('x-client-key', webKey()).send({ sendLimits: { timezone: 'Mars/Olympus' } }).expect(400);
      await http().put('/system-settings').set('x-client-key', pluginKey()).send({ sendLimits: { perDay: 99 } }).expect(403);
    });
  });

  describe('línea de baja en primeros correos (B1-S4, AC8)', () => {
    const LINE = 'Si no deseas recibir más correos míos, responde con la palabra BAJA y no volveré a escribirte.';
    const channelOf = async (email: string) =>
      (await http().post(`/companies/${companyId}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: email }).expect(201)).body.id as string;
    const draftTo = async (email: string, body: string) => {
      const recipientChannelId = await channelOf(email);
      const res = await http()
        .post('/drafts')
        .set('x-client-key', webKey())
        .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId, subject: 'Asunto', body })
        .expect(201);
      return res.body as { id: string; body: string; contentHash: string; recipientChannelId: string };
    };

    it('al crear un primer contacto, el cuerpo termina con la línea (tras una línea en blanco) y el hash la incluye', async () => {
      const d = await draftTo('nuevo@baja-uno.example', 'Hola, me interesa el puesto.');
      expect(d.body).toBe(`Hola, me interesa el puesto.\n\n${LINE}`);
      const { computeDraftHash } = await import('../src/modules/drafts/draft-hash.js');
      expect(d.contentHash).toBe(computeDraftHash({ body: d.body, recipientChannelId: d.recipientChannelId, attachments: [] }));
    });

    it('no la duplica si el borrador ya la trae, ni al editarlo', async () => {
      const d = await draftTo('nuevo@baja-dos.example', `Hola.\n\n${LINE}`);
      expect(d.body.split(LINE)).toHaveLength(2);
      const rev = await http().patch(`/drafts/${d.id}/revise`).set('x-client-key', webKey()).send({ body: 'Otro texto' }).expect(200);
      expect(rev.body.body).toBe(`Otro texto\n\n${LINE}`);
      const again = await http().patch(`/drafts/${rev.body.id}/revise`).set('x-client-key', webKey()).send({ subject: 'Otro asunto' }).expect(200);
      expect(again.body.body).toBe(`Otro texto\n\n${LINE}`);
    });

    it('un correo a quien ya recibió uno nuestro (seguimiento) no lleva la línea', async () => {
      const first = await approvedDraft('seguimiento@baja-tres.example');
      await http().post(`/communications/send/${first.draftId}`).set('x-client-key', webKey()).expect(201);
      const follow = await draftTo('seguimiento@baja-tres.example', 'Retomo mi correo anterior.');
      expect(follow.body).toBe('Retomo mi correo anterior.');
    });

    it('una respuesta en un hilo existente (hay mensajes con ese contacto) no lleva la línea', async () => {
      const contact = await prisma.mailContact.create({ data: { email: 'hilo@baja-cuatro.example' } });
      await prisma.mailMessage.create({
        data: {
          contactId: contact.id, direction: 'INBOUND', gmailMessageId: 'g-baja-4', gmailThreadId: 't-baja-4',
          fromAddress: 'hilo@baja-cuatro.example', toAddresses: ['me@x.test'], subject: 'Hola', snippet: '', bodyText: 'hola', sentAt: new Date(),
        },
      });
      const d = await draftTo('hilo@baja-cuatro.example', 'Gracias por responder.');
      expect(d.body).toBe('Gracias por responder.');
      await prisma.mailMessage.deleteMany();
      await prisma.mailContact.deleteMany();
    });

    it('el guard bloquea un primer contacto aprobado sin la línea: 409 missing_unsubscribe_line, sin gastar la aprobación; por verify también', async () => {
      const channelId = await channelOf('sinlinea@baja-cinco.example');
      const { computeDraftHash } = await import('../src/modules/drafts/draft-hash.js');
      const body = 'Hola sin línea de baja';
      const draft = await prisma.outreachDraft.create({
        data: { targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId: channelId, subject: 'S', body, contentHash: computeDraftHash({ body, recipientChannelId: channelId, attachments: [] }) },
      });
      const approval = await http().post('/approvals').set('x-client-key', webKey()).send({ draftId: draft.id, channel: 'DASHBOARD' }).expect(201);
      const res = await http().post(`/communications/send/${draft.id}`).set('x-client-key', webKey()).expect(409);
      expect(res.body.reason).toBe('missing_unsubscribe_line');
      expect(sent).toHaveLength(0);
      expect(await approvalUsed(approval.body.id)).toBe(false);
      const v = await http().post('/approvals/verify').set('x-client-key', pluginKey()).send({ to: 'sinlinea@baja-cinco.example', subject: 'S', body, consume: true }).expect(200);
      expect(v.body).toMatchObject({ allowed: false, reason: 'missing_unsubscribe_line' });
      expect(await approvalUsed(approval.body.id)).toBe(false);
    });

    it('el borrador guarda la línea usada; cambiar el texto en Configuración NO bloquea lo ya aprobado, y revise la sustituye (nunca dos)', async () => {
      const d = await approvedDraft('cambia@baja-siete.example');
      const stored = await prisma.outreachDraft.findUniqueOrThrow({ where: { id: d.draftId } });
      expect(stored.unsubscribeLine).toBe(LINE);
      await setLimits({ unsubscribeLine: 'Responde BAJA y no te escribo más.' });
      await http().post(`/communications/send/${d.draftId}`).set('x-client-key', webKey()).expect(201);

      const e = await draftTo('cambia@baja-ocho.example', 'Hola de nuevo.');
      expect(e.body.endsWith(LINE)).toBe(false); // ya se creó con la línea nueva
      const NEW = 'Responde BAJA y no te escribo más.';
      expect(e.body).toBe(`Hola de nuevo.\n\n${NEW}`);
      await setLimits({ unsubscribeLine: 'Otra línea: escribe BAJA.' });
      const rev = await http().patch(`/drafts/${e.id}/revise`).set('x-client-key', webKey()).send({ body: e.body }).expect(200);
      expect(rev.body.body).toBe('Hola de nuevo.\n\nOtra línea: escribe BAJA.');
      expect(rev.body.unsubscribeLine).toBe('Otra línea: escribe BAJA.');
      expect(rev.body.body.split('BAJA')).toHaveLength(2);
    });

    it('lo aprobado es lo que sale: el cuerpo enviado incluye la línea', async () => {
      const d = await approvedDraft('sale@baja-seis.example');
      await http().post(`/communications/send/${d.draftId}`).set('x-client-key', webKey()).expect(201);
      expect(d.verifyBody.body.endsWith(LINE)).toBe(true);
    });
  });
});
