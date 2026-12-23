import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { gmail_v1 } from 'googleapis';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MailSyncService } from '../src/modules/communications/mail-sync.service.js';
import { computeDraftHash } from '../src/modules/drafts/draft-hash.js';
import { MailAuthService } from '../src/modules/mail-auth/mail-auth.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

const DOMAIN = 'mailbox-e2e.test';
const ME = 'me@gmail.com';
const b64u = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

// Integración contra Postgres real (DEC-028): bandeja (Slice 4) y
// POST /approvals/verify para el hook de Gmail MCP.
describe('Mailbox (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  let companyId: string;
  let channelA: string; // ana@ (con borrador pendiente)
  let contactA: string;
  let contactB: string;
  let contactC: string;

  const cleanup = async () => {
    const company = { company: { domain: DOMAIN } };
    await prisma.communicationEvent.deleteMany({ where: { draft: { recipientChannel: company } } });
    await prisma.outreachApproval.deleteMany({ where: { draft: { recipientChannel: company } } });
    await prisma.mailMessage.deleteMany({ where: { contact: company } });
    await prisma.outreachDraft.deleteMany({ where: { recipientChannel: company } });
    await prisma.mailContact.deleteMany({ where: company });
    await prisma.contactChannel.deleteMany({ where: company });
    await prisma.company.deleteMany({ where: { domain: DOMAIN } });
    await prisma.auditEvent.deleteMany({ where: { action: { startsWith: 'communication.mcp_' } } });
    await prisma.mailAccount.deleteMany();
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();

    const company = await prisma.company.create({ data: { name: 'Zeta Mailbox', domain: DOMAIN } });
    companyId = company.id;
    const a = await prisma.contactChannel.create({
      data: { companyId, type: 'EMAIL', value: ` Ana@${DOMAIN} `, personName: 'Ana Pérez', role: 'CTO' },
    });
    channelA = a.id;
    const b = await prisma.contactChannel.create({
      data: { companyId, type: 'EMAIL', value: `bob@${DOMAIN}`, personName: 'Bob' },
    });
    contactA = (await prisma.mailContact.create({
      data: { email: `ana@${DOMAIN}`, contactChannelId: a.id, companyId, lastMessageAt: new Date('2026-11-10T10:00:00Z'), unreadCount: 1 },
    })).id;
    contactB = (await prisma.mailContact.create({
      data: { email: `bob@${DOMAIN}`, contactChannelId: b.id, companyId, lastMessageAt: new Date('2026-11-10T10:00:00Z') },
    })).id;
    contactC = (await prisma.mailContact.create({ data: { email: `info@${DOMAIN}`, companyId } })).id;

    // Borrador pendiente para ana@.
    await prisma.outreachDraft.create({
      data: {
        targetType: 'COMPANY_TARGET',
        recipientChannelId: channelA,
        subject: 'pendiente',
        body: 'pendiente',
        contentHash: 'x',
        status: 'PENDING_APPROVAL',
      },
    });

    // Tres mensajes de ana@: dos en el mismo hilo, uno con la misma fecha.
    const base = { contactId: contactA, fromAddress: `ana@${DOMAIN}`, toAddresses: [ME], bodyText: 'texto' };
    await prisma.mailMessage.createMany({
      data: [
        { ...base, id: '00000000-0000-4000-8000-000000000001', direction: 'OUTBOUND', fromAddress: ME, toAddresses: [`ana@${DOMAIN}`], gmailMessageId: 'mb-1', gmailThreadId: 'th-1', subject: 'Hola', snippet: 's1', sentAt: new Date('2026-11-08T10:00:00Z'), readAt: new Date() },
        { ...base, id: '00000000-0000-4000-8000-000000000002', direction: 'INBOUND', gmailMessageId: 'mb-2', gmailThreadId: 'th-1', subject: 'Re: Hola', snippet: 's2', bodyHtml: '<p>hola<script>x</script></p>', attachmentNames: ['cv.pdf'], sentAt: new Date('2026-11-10T10:00:00Z') },
        { ...base, id: '00000000-0000-4000-8000-000000000003', direction: 'INBOUND', gmailMessageId: 'mb-3', gmailThreadId: 'th-2', subject: 'Otro', snippet: 's3', sentAt: new Date('2026-11-10T10:00:00Z'), readAt: new Date() },
      ],
    });
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  type Item = { id: string; email: string };
  const ours = (items: Item[]) => items.filter((i) => i.email.endsWith(DOMAIN));

  describe('GET /mail/contacts', () => {
    it('lists by lastMessageAt desc nulls last, id, with summary fields', async () => {
      const res = await http().get('/mail/contacts?limit=100').set('x-client-key', webKey()).expect(200);
      const items = ours(res.body.items);
      const tied = [contactA, contactB].sort();
      expect(items.map((i: { id: string }) => i.id)).toEqual([...tied, contactC]);
      const ana = items.find((i: { id: string }) => i.id === contactA);
      expect(ana).toMatchObject({
        email: `ana@${DOMAIN}`,
        companyId,
        companyName: 'Zeta Mailbox',
        contactChannelId: channelA,
        personName: 'Ana Pérez',
        role: 'CTO',
        unreadCount: 1,
        pendingDrafts: 1,
        lastMessage: { direction: 'INBOUND', sentAt: '2026-11-10T10:00:00.000Z' },
      });
      expect(items.find((i: { id: string }) => i.id === contactC)).toMatchObject({ lastMessage: null, lastMessageAt: null, pendingDrafts: 0 });
    });

    it('keyset pagination is stable and covers everything without repeats', async () => {
      const all = await http().get('/mail/contacts?limit=100').set('x-client-key', webKey()).expect(200);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const url: string = `/mail/contacts?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const page = await http().get(url).set('x-client-key', webKey()).expect(200);
        expect(page.body.items.length).toBeLessThanOrEqual(1);
        seen.push(...page.body.items.map((i: { id: string }) => i.id));
        cursor = page.body.nextCursor;
      } while (cursor);
      expect(seen).toEqual(all.body.items.map((i: { id: string }) => i.id));
    });

    it('filters unread and pending, and searches email/company/person', async () => {
      const unread = await http().get('/mail/contacts?filter=unread&limit=100').set('x-client-key', webKey()).expect(200);
      expect(ours(unread.body.items).map((i: { id: string }) => i.id)).toEqual([contactA]);
      const pending = await http().get('/mail/contacts?filter=pending&limit=100').set('x-client-key', webKey()).expect(200);
      expect(ours(pending.body.items).map((i: { id: string }) => i.id)).toEqual([contactA]);
      const byPerson = await http().get('/mail/contacts?q=BOB').set('x-client-key', webKey()).expect(200);
      expect(byPerson.body.items.map((i: { id: string }) => i.id)).toEqual([contactB]);
      const byCompany = await http().get('/mail/contacts?q=zeta mail&limit=100').set('x-client-key', webKey()).expect(200);
      expect(byCompany.body.items).toHaveLength(3);
      const byEmail = await http().get(`/mail/contacts?q=INFO@${DOMAIN}`).set('x-client-key', webKey()).expect(200);
      expect(byEmail.body.items.map((i: { id: string }) => i.id)).toEqual([contactC]);
    });

    it('validates query (400) and requires a client key (401)', async () => {
      await http().get('/mail/contacts?filter=nope').set('x-client-key', webKey()).expect(400);
      await http().get('/mail/contacts?limit=0').set('x-client-key', webKey()).expect(400);
      await http().get('/mail/contacts?cursor=garbage').set('x-client-key', webKey()).expect(400);
      await http().get('/mail/contacts').expect(401);
    });
  });

  describe('contact detail and messages', () => {
    it('GET /mail/contacts/:id returns contact + company; 404 if missing', async () => {
      const res = await http().get(`/mail/contacts/${contactA}`).set('x-client-key', webKey()).expect(200);
      expect(res.body).toMatchObject({ id: contactA, email: `ana@${DOMAIN}`, company: { id: companyId, name: 'Zeta Mailbox', domain: DOMAIN }, personName: 'Ana Pérez' });
      await http().get('/mail/contacts/00000000-0000-4000-8000-0000000000ff').set('x-client-key', webKey()).expect(404);
    });

    it('lists messages sentAt desc with stable keyset pages', async () => {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const url: string = `/mail/contacts/${contactA}/messages?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const page = await http().get(url).set('x-client-key', webKey()).expect(200);
        ids.push(...page.body.items.map((m: { id: string }) => m.id));
        cursor = page.body.nextCursor;
      } while (cursor);
      expect(ids).toEqual([
        '00000000-0000-4000-8000-000000000003',
        '00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000001',
      ]);
      const first = await http().get(`/mail/contacts/${contactA}/messages`).set('x-client-key', webKey()).expect(200);
      expect(first.body.items[1]).toMatchObject({ direction: 'INBOUND', hasAttachments: true, gmailThreadId: 'th-1', draftId: null, readAt: null });
      expect(first.body.items[1].bodyText).toBeUndefined();
      await http().get('/mail/contacts/00000000-0000-4000-8000-0000000000ff/messages').set('x-client-key', webKey()).expect(404);
    });

    it('GET /mail/messages/:id returns full body and the thread in asc order', async () => {
      const res = await http().get('/mail/messages/00000000-0000-4000-8000-000000000002').set('x-client-key', webKey()).expect(200);
      expect(res.body).toMatchObject({ bodyText: 'texto', bodyHtml: '<p>hola<script>x</script></p>', attachmentNames: ['cv.pdf'] });
      expect(res.body.thread.map((m: { id: string }) => m.id)).toEqual([
        '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000002',
      ]);
      await http().get('/mail/messages/00000000-0000-4000-8000-0000000000ff').set('x-client-key', webKey()).expect(404);
    });
  });

  describe('PATCH /mail/messages/:id/read', () => {
    const unreadOf = async (id: string) => (await prisma.mailContact.findUniqueOrThrow({ where: { id } })).unreadCount;
    const inbound = '00000000-0000-4000-8000-000000000002';
    const outbound = '00000000-0000-4000-8000-000000000001';

    it('is idempotent, never negative, and only counts INBOUND', async () => {
      await http().patch(`/mail/messages/${inbound}/read`).set('x-client-key', webKey()).send({ read: true }).expect(200);
      expect(await unreadOf(contactA)).toBe(0);
      const again = await http().patch(`/mail/messages/${inbound}/read`).set('x-client-key', webKey()).send({ read: true }).expect(200);
      expect(again.body.readAt).not.toBeNull();
      expect(await unreadOf(contactA)).toBe(0);

      await http().patch(`/mail/messages/${inbound}/read`).set('x-client-key', webKey()).send({ read: false }).expect(200);
      await http().patch(`/mail/messages/${inbound}/read`).set('x-client-key', webKey()).send({ read: false }).expect(200);
      expect(await unreadOf(contactA)).toBe(1);

      // OUTBOUND no toca el contador.
      await http().patch(`/mail/messages/${outbound}/read`).set('x-client-key', webKey()).send({ read: false }).expect(200);
      expect(await unreadOf(contactA)).toBe(1);
      await http().patch(`/mail/messages/${outbound}/read`).set('x-client-key', webKey()).send({ read: true }).expect(200);

      // Contador ya a 0 con un INBOUND sin leer (deriva): no baja de 0.
      await prisma.mailContact.update({ where: { id: contactA }, data: { unreadCount: 0 } });
      await http().patch(`/mail/messages/${inbound}/read`).set('x-client-key', webKey()).send({ read: true }).expect(200);
      expect(await unreadOf(contactA)).toBe(0);
    });

    it('400 on bad body, 404 on unknown id', async () => {
      await http().patch(`/mail/messages/${inbound}/read`).set('x-client-key', webKey()).send({ read: 'yes' }).expect(400);
      await http().patch('/mail/messages/00000000-0000-4000-8000-0000000000ff/read').set('x-client-key', webKey()).send({ read: true }).expect(404);
    });
  });

  describe('POST /mail/sync', () => {
    it('returns the sync result, 409 while another sync runs, 403 for the plugin', async () => {
      const sync = app.get(MailSyncService, { strict: false });
      let release!: () => void;
      const spy = vi.spyOn(sync, 'sync').mockImplementation(
        () => new Promise((resolve) => { release = () => resolve({ status: 'SKIPPED', reason: 'NO_ACCOUNT' }); }),
      );
      try {
        const first = http().post('/mail/sync').set('x-client-key', webKey()).then((r) => r);
        await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
        await http().post('/mail/sync').set('x-client-key', webKey()).expect(409);
        release();
        const res = await first;
        expect(res.status).toBe(201);
        expect(res.body).toEqual({ status: 'SKIPPED', reason: 'NO_ACCOUNT' });
        // Liberado el lock, se puede volver a sincronizar.
        spy.mockResolvedValueOnce({ status: 'EXPIRED' });
        await http().post('/mail/sync').set('x-client-key', webKey()).expect(201, { status: 'EXPIRED' });
        await http().post('/mail/sync').set('x-client-key', pluginKey()).expect(403);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('POST /approvals/verify', () => {
    const SUBJECT = 'Candidatura backend';
    const BODY = 'Hola Ana,\n\nme interesa el puesto.';
    let draftId: string;

    const hashOf = (body: string, channel = channelA) =>
      computeDraftHash({ body, recipientChannelId: channel, attachments: [], recipientAddress: `ana@${DOMAIN}` });

    const approve = (over: { approvedHash?: string; expiresAt?: Date } = {}) =>
      prisma.outreachApproval.create({
        data: {
          draftId,
          approvedHash: over.approvedHash ?? hashOf(BODY),
          approvedRecipient: channelA,
          approvedAddress: `ana@${DOMAIN}`,
          approvedAttachments: [],
          channel: 'DASHBOARD',
          expiresAt: over.expiresAt ?? new Date(Date.now() + 3600_000),
        },
      });

    const verify = (body: Record<string, unknown>, key = pluginKey()) =>
      http().post('/approvals/verify').set('x-client-key', key).send(body);

    // Mismo contenido con espacios/mayúsculas distintos: normalizeEmail + mailContentHash.
    const payload = (consume: boolean) => ({ to: ` ANA@${DOMAIN}`, subject: SUBJECT, body: 'Hola Ana,\r\n\r\nme interesa el puesto.  ', consume });

    beforeEach(async () => {
      await prisma.communicationEvent.deleteMany({ where: { draft: { recipientChannelId: channelA } } });
      await prisma.outreachApproval.deleteMany({ where: { draft: { recipientChannelId: channelA } } });
      await prisma.mailMessage.deleteMany({ where: { draft: { recipientChannelId: channelA } } });
      await prisma.outreachDraft.deleteMany({ where: { recipientChannelId: channelA, subject: SUBJECT } });
      const draft = await prisma.outreachDraft.create({
        data: { targetType: 'COMPANY_TARGET', recipientChannelId: channelA, subject: SUBJECT, body: BODY, contentHash: hashOf(BODY), status: 'APPROVED' },
      });
      draftId = draft.id;
    });

    it('401 without key, 400 on invalid body', async () => {
      await http().post('/approvals/verify').send(payload(false)).expect(401);
      await verify({ to: 'x', subject: 's' }).expect(400);
      // .strict(): una clave desconocida es 400 (el hook bloquea).
      await verify({ ...payload(false), extra: 1 }).expect(400);
    });

    it('blocks when there is no approval and records the rejected attempt', async () => {
      const res = await verify(payload(true)).expect(200);
      expect(res.body).toMatchObject({ allowed: false, draftId, reason: 'no_valid_approval' });
      const ev = await prisma.communicationEvent.findFirstOrThrow({ where: { draftId, type: 'SEND_ATTEMPT' } });
      expect(ev.detail).toMatchObject({ rejected: true, via: 'MCP', reason: 'no_valid_approval' });
      const audit = await prisma.auditEvent.findFirst({ where: { action: 'communication.mcp_send_blocked', entityId: draftId } });
      expect(audit?.actorType).toBe('AGENT');
    });

    it('blocks content that matches no draft', async () => {
      const res = await verify({ ...payload(false), body: 'otro texto' }).expect(200);
      expect(res.body).toEqual({ allowed: false, reason: 'no_matching_draft' });
    });

    it('blocks an approval of another version and an expired approval', async () => {
      await approve({ approvedHash: hashOf('versión anterior') });
      expect((await verify(payload(false)).expect(200)).body).toMatchObject({ allowed: false, reason: 'no_valid_approval' });
      await prisma.outreachApproval.deleteMany({ where: { draftId } });
      await approve({ expiresAt: new Date(Date.now() - 1000) });
      expect((await verify(payload(false)).expect(200)).body).toMatchObject({ allowed: false, reason: 'approval_expired' });
    });

    it('blocks extra recipients (cc/bcc) and attachments', async () => {
      await approve();
      expect((await verify({ ...payload(true), bcc: ['spy@evil.test'] }).expect(200)).body).toMatchObject({ allowed: false, reason: 'extra_recipients' });
      expect((await verify({ ...payload(true), cc: ['otro@x.test'] }).expect(200)).body).toMatchObject({ allowed: false, reason: 'extra_recipients' });
      expect((await verify({ ...payload(true), attachments: ['cv.pdf'] }).expect(200)).body).toMatchObject({ allowed: false, reason: 'attachments_unsupported' });
      await prisma.outreachDraft.update({ where: { id: draftId }, data: { attachments: ['cv.pdf'] } });
      expect((await verify(payload(true)).expect(200)).body).toMatchObject({ allowed: false, draftId, reason: 'attachments_unsupported' });
      // Ninguno gastó la aprobación.
      expect(await prisma.outreachApproval.count({ where: { draftId, usedAt: null } })).toBe(1);
    });

    it('content comparison is strict: different inner whitespace is blocked', async () => {
      await approve();
      const res = await verify({ ...payload(false), body: 'Hola  Ana,\n\nme interesa   el puesto.' }).expect(200);
      expect(res.body).toEqual({ allowed: false, reason: 'no_matching_draft' });
    });

    it('a failed probe without consume records no event nor audit', async () => {
      const res = await verify(payload(false)).expect(200);
      expect(res.body).toMatchObject({ allowed: false, reason: 'no_valid_approval' });
      expect(await prisma.communicationEvent.count({ where: { draftId } })).toBe(0);
      expect(await prisma.auditEvent.count({ where: { action: 'communication.mcp_send_blocked', entityId: draftId } })).toBe(0);
    });

    it('allows without consuming, then consumes once; second consume is already_used', async () => {
      const approval = await approve();
      const dry = await verify(payload(false), webKey()).expect(200);
      expect(dry.body).toEqual({ allowed: true, draftId, approvalId: approval.id });
      expect((await prisma.outreachApproval.findUniqueOrThrow({ where: { id: approval.id } })).usedAt).toBeNull();
      expect(await prisma.communicationEvent.count({ where: { draftId } })).toBe(0);

      const ok = await verify(payload(true)).expect(200);
      expect(ok.body).toEqual({ allowed: true, draftId, approvalId: approval.id });
      expect((await prisma.outreachApproval.findUniqueOrThrow({ where: { id: approval.id } })).usedAt).not.toBeNull();
      const attempt = await prisma.communicationEvent.findFirstOrThrow({ where: { draftId, type: 'SEND_ATTEMPT' } });
      expect(attempt).toMatchObject({ approvalId: approval.id, detail: { via: 'MCP', approvalId: approval.id } });
      expect(await prisma.auditEvent.count({ where: { action: 'communication.mcp_send_authorized', entityId: draftId } })).toBe(1);

      const again = await verify(payload(true)).expect(200);
      expect(again.body).toMatchObject({ allowed: false, draftId, reason: 'already_used' });
    });

    it('verify(consume) then sync stores the sent mail as MCP and creates SENT', async () => {
      await approve();
      await verify(payload(true)).expect(200);

      const account = await prisma.mailAccount.create({ data: { email: ME, encryptedRefreshToken: 'unused' } });
      const message: gmail_v1.Schema$Message = {
        id: 'mb-mcp-1',
        threadId: 'th-mcp',
        snippet: 'Hola Ana',
        labelIds: ['SENT'],
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: ME },
            { name: 'To', value: `Ana <ana@${DOMAIN}>` },
            { name: 'Subject', value: SUBJECT },
            { name: 'Date', value: 'Thu, 19 Nov 2026 10:00:00 +0000' },
          ],
          body: { data: b64u('Hola Ana,\r\n\r\nme interesa el puesto.\r\n') },
        },
      };
      const gmail = {
        users: {
          getProfile: async () => ({ data: { emailAddress: ME, historyId: '500' } }),
          messages: {
            list: async () => ({ data: { messages: [{ id: 'mb-mcp-1' }] } }),
            get: async () => ({ data: message }),
          },
        },
      } as unknown as gmail_v1.Gmail;
      const mailAuth = app.get(MailAuthService, { strict: false });
      const spy = vi.spyOn(mailAuth, 'getAuthorizedGmail').mockResolvedValue({ gmail, email: ME, accountId: account.id });
      try {
        await http().post('/mail/sync').set('x-client-key', webKey()).expect(201);
      } finally {
        spy.mockRestore();
      }
      const stored = await prisma.mailMessage.findUniqueOrThrow({ where: { gmailMessageId: 'mb-mcp-1' } });
      expect(stored).toMatchObject({ sentVia: 'MCP', draftId, direction: 'OUTBOUND' });
      const sent = await prisma.communicationEvent.findMany({ where: { draftId, type: 'SENT' } });
      expect(sent).toHaveLength(1);
      expect(sent[0].detail).toMatchObject({ sentVia: 'MCP' });
    });
  });
});
