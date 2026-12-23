import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { gmail_v1 } from 'googleapis';
import { AuditModule } from '../src/core/audit/audit.module.js';
import { MailSyncWorkerModule } from '../src/modules/communications/communications.module.js';
import { MailSyncService } from '../src/modules/communications/mail-sync.service.js';
import { MailboxService } from '../src/modules/communications/mailbox.service.js';
import { computeDraftHash } from '../src/modules/drafts/draft-hash.js';
import { InterviewRemindersWorkerService } from '../src/modules/interviews/interview-reminders.worker.js';
import { NotificationsModule } from '../src/modules/notifications/notifications.module.js';
import { PrismaModule } from '../src/core/prisma/prisma.module.js';
import { WorkerModule } from '../src/worker.module.js';
import { MailAuthService } from '../src/modules/mail-auth/mail-auth.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

const ME = 'me@gmail.com';
const b64u = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

interface FakeMsg {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  date: string;
  unread?: boolean;
  // Solo text/html (sin text/plain).
  html?: string;
}

function toGmail(m: FakeMsg): gmail_v1.Schema$Message {
  return {
    id: m.id,
    threadId: m.threadId,
    snippet: m.body.slice(0, 20),
    labelIds: m.unread ? ['INBOX', 'UNREAD'] : ['INBOX'],
    payload: {
      mimeType: 'multipart/alternative',
      headers: [
        { name: 'From', value: m.from },
        { name: 'To', value: m.to },
        { name: 'Subject', value: m.subject },
        { name: 'Date', value: m.date },
      ],
      parts: m.html
        ? [{ mimeType: 'text/html', body: { data: b64u(m.html) } }]
        : [
            { mimeType: 'text/plain', body: { data: b64u(m.body) } },
            { mimeType: 'text/html', body: { data: b64u(`<p>${m.body}</p>`) } },
          ],
    },
  };
}

// Mock solo en la frontera: el cliente Gmail. Mensajes en memoria, historial
// como lista de (historyId, messageId).
class FakeGmail {
  messages = new Map<string, FakeMsg>();
  history: { historyId: number; messageId: string }[] = [];
  historyId = 100;
  historyError: unknown = null;
  getError: unknown = null;
  // Fallos por mensaje: cuántas lecturas más fallarán (Infinity = siempre).
  failIds = new Map<string, number>();
  calls = { list: 0, history: 0, get: 0 };

  private self() {
    return this;
  }

  add(m: FakeMsg) {
    this.messages.set(m.id, m);
    this.historyId++;
    this.history.push({ historyId: this.historyId, messageId: m.id });
  }

  client(): gmail_v1.Gmail {
    const self: FakeGmail = this.self();
    const users = {
      getProfile: async () => ({ data: { emailAddress: ME, historyId: String(self.historyId) } }),
      messages: {
        list: async ({ pageToken }: { pageToken?: string }) => {
          self.calls.list++;
          const ids = [...self.messages.keys()].reverse();
          const start = pageToken ? Number(pageToken) : 0;
          const page = ids.slice(start, start + 2);
          return {
            data: {
              messages: page.map((id) => ({ id })),
              nextPageToken: start + 2 < ids.length ? String(start + 2) : undefined,
            },
          };
        },
        get: async ({ id }: { id: string }) => {
          self.calls.get++;
          if (self.getError) throw self.getError;
          const left = self.failIds.get(id) ?? 0;
          if (left > 0) {
            self.failIds.set(id, left - 1);
            throw new Error(`boom ${id}`);
          }
          const m = self.messages.get(id);
          if (!m) throw Object.assign(new Error('Not Found'), { code: 404 });
          return { data: toGmail(m) };
        },
      },
      history: {
        list: async ({ startHistoryId, pageToken }: { startHistoryId: string; pageToken?: string }) => {
          self.calls.history++;
          if (self.historyError) throw self.historyError;
          const entries = self.history.filter((h) => h.historyId > Number(startHistoryId));
          const start = pageToken ? Number(pageToken) : 0;
          const page = entries.slice(start, start + 1);
          return {
            data: {
              history: page.map((h) => ({
                id: String(h.historyId),
                messagesAdded: [{ message: { id: h.messageId } }],
              })),
              historyId: String(self.historyId),
              nextPageToken: start + 1 < entries.length ? String(start + 1) : undefined,
            },
          };
        },
      },
    };
    return { users } as unknown as gmail_v1.Gmail;
  }
}

// Integración contra Postgres real (DEC-028).
describe('MailSyncService (e2e)', () => {
  let prisma: PrismaService;
  let service: MailSyncService;
  let mailAuth: MailAuthService;
  let fake: FakeGmail;
  let accountId: string;
  let channelId: string;
  const savedEnv = { ...process.env };

  const cleanup = async () => {
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.mailMessage.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.auditEvent.deleteMany({ where: { action: { startsWith: 'mail.sync' } } });
    await prisma.application.deleteMany({ where: { jobOpportunity: { company: { domain: 'acme-sync.test' } } } });
    await prisma.jobOpportunity.deleteMany({ where: { company: { domain: 'acme-sync.test' } } });
    await prisma.jobSource.deleteMany({ where: { name: 'Acme Sync Source' } });
    await prisma.mailContact.deleteMany();
    await prisma.contactChannel.deleteMany({ where: { company: { domain: 'acme-sync.test' } } });
    await prisma.company.deleteMany({ where: { domain: 'acme-sync.test' } });
    await prisma.mailAccount.deleteMany();
  };

  const msg = (over: Partial<FakeMsg> & { id: string }): FakeMsg => ({
    threadId: `t-${over.id}`,
    from: 'Ana <jobs@acme-sync.test>',
    to: `Yo <${ME}>`,
    subject: 'Hola',
    body: 'cuerpo',
    date: 'Tue, 14 Nov 2026 10:00:00 +0000',
    ...over,
  });

  const hashOf = (body: string) =>
    computeDraftHash({ body, recipientChannelId: channelId, attachments: [], recipientAddress: 'jobs@acme-sync.test' });

  const createDraft = async (
    subject: string,
    body: string,
    approvalUsed = true,
    jobOpportunityId?: string,
  ) => {
    const draft = await prisma.outreachDraft.create({
      data: {
        targetType: 'JOB_OPPORTUNITY',
        jobOpportunityId,
        recipientChannelId: channelId,
        subject,
        body,
        contentHash: hashOf(body),
      },
    });
    await prisma.outreachApproval.create({
      data: {
        draftId: draft.id,
        approvedHash: hashOf(body),
        approvedRecipient: channelId,
        approvedAddress: 'jobs@acme-sync.test',
        approvedAttachments: [],
        channel: 'DASHBOARD',
        expiresAt: new Date(Date.now() + 3600_000),
        usedAt: approvalUsed ? new Date() : null,
      },
    });
    return draft;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    // El módulo real del worker: comprueba que sus dependencias resuelven.
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, AuditModule, NotificationsModule, MailSyncWorkerModule],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(MailSyncService, { strict: false });
    mailAuth = moduleRef.get(MailAuthService, { strict: false });
  });

  beforeEach(async () => {
    await cleanup();
    const company = await prisma.company.create({ data: { name: 'Acme Sync', domain: 'acme-sync.test' } });
    const channel = await prisma.contactChannel.create({
      data: { companyId: company.id, type: 'EMAIL', value: 'jobs@acme-sync.test' },
    });
    channelId = channel.id;
    const account = await prisma.mailAccount.create({
      data: { email: ME, encryptedRefreshToken: 'unused', historyId: null },
    });
    accountId = account.id;
    fake = new FakeGmail();
    vi.spyOn(mailAuth, 'getAuthorizedGmail').mockImplementation(async () => ({
      gmail: fake.client(),
      email: 'Me@Gmail.com',
      accountId,
    }));
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
    process.env = savedEnv;
  });

  it('first load lists 90 days, stores known contacts only and saves historyId', async () => {
    fake.add(msg({ id: 'a1', unread: true }));
    fake.add(msg({ id: 'a2', from: 'Otro <random@unknown.test>' }));
    fake.add(msg({ id: 'a3', from: ME, to: '"Jobs, Acme" <JOBS@acme-sync.test>', date: 'Wed, 15 Nov 2026 10:00:00 +0000' }));

    const result = await service.sync();

    expect(result).toMatchObject({ status: 'COMPLETED', mode: 'FULL', fetched: 3, stored: 2, ignored: 1 });
    expect(fake.calls.list).toBe(2);
    const stored = await prisma.mailMessage.findMany({ orderBy: { gmailMessageId: 'asc' } });
    expect(stored.map((m) => [m.gmailMessageId, m.direction, m.sentVia])).toEqual([
      ['a1', 'INBOUND', null],
      ['a3', 'OUTBOUND', 'MANUAL_GMAIL'],
    ]);
    expect(stored[0]).toMatchObject({ fromAddress: 'jobs@acme-sync.test', bodyText: 'cuerpo', bodyHtml: '<p>cuerpo</p>' });
    // DEC-048: nada del desconocido, ni mensaje ni contacto.
    expect(await prisma.mailContact.count({ where: { email: 'random@unknown.test' } })).toBe(0);
    const contact = await prisma.mailContact.findUniqueOrThrow({ where: { email: 'jobs@acme-sync.test' } });
    expect(contact.unreadCount).toBe(1);
    expect(contact.lastMessageAt).toEqual(new Date('2026-11-15T10:00:00Z'));
    const account = await prisma.mailAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.historyId).toBe('103');
    const audit = await prisma.auditEvent.findFirst({
      where: { action: 'mail.sync_completed', entityId: accountId },
    });
    expect(audit?.after).toMatchObject({ fetched: 3, stored: 2, ignored: 1, events: 0 });
  });

  it('INBOUND already read in Gmail and OUTBOUND get readAt = sentAt; marking read does not touch the counter', async () => {
    fake.add(msg({ id: 'r1' }));
    fake.add(msg({ id: 'r2', unread: true }));
    fake.add(msg({ id: 'r3', from: ME, to: 'jobs@acme-sync.test' }));
    await service.sync();
    const byId = async (g: string) => prisma.mailMessage.findUniqueOrThrow({ where: { gmailMessageId: g } });
    const r1 = await byId('r1');
    expect(r1.readAt).toEqual(r1.sentAt);
    expect((await byId('r2')).readAt).toBeNull();
    const r3 = await byId('r3');
    expect(r3.readAt).toEqual(r3.sentAt);
    const mailbox = new MailboxService(prisma, service);
    await mailbox.markRead(r1.id, true);
    const contact = await prisma.mailContact.findUniqueOrThrow({ where: { email: 'jobs@acme-sync.test' } });
    expect(contact.unreadCount).toBe(1);
  });

  it('incremental sync reads history since historyId and is idempotent', async () => {
    fake.add(msg({ id: 'b1', unread: true }));
    await service.sync();
    fake.add(msg({ id: 'b2', unread: true, date: 'Thu, 16 Nov 2026 10:00:00 +0000' }));
    fake.add(msg({ id: 'b3', from: 'x@unknown.test' }));

    const second = await service.sync();
    expect(second).toMatchObject({ status: 'COMPLETED', mode: 'INCREMENTAL', fetched: 2, stored: 1, ignored: 1 });
    expect(fake.calls.list).toBe(1);

    // Mismo historyId: no hay nada nuevo; y forzar el re-procesado no duplica.
    const third = await service.sync();
    expect(third).toMatchObject({ mode: 'INCREMENTAL', fetched: 0, stored: 0 });
    await prisma.mailAccount.update({ where: { id: accountId }, data: { historyId: '100' } });
    const replay = await service.sync();
    expect(replay).toMatchObject({ stored: 0 });

    expect(await prisma.mailMessage.count()).toBe(2);
    const contact = await prisma.mailContact.findUniqueOrThrow({ where: { email: 'jobs@acme-sync.test' } });
    expect(contact.unreadCount).toBe(2);
    expect(contact.lastMessageAt).toEqual(new Date('2026-11-16T10:00:00Z'));
    expect((await prisma.mailAccount.findUniqueOrThrow({ where: { id: accountId } })).historyId).toBe('103');
  });

  it('OUTBOUND sent by the backend links its draft without duplicating SENT', async () => {
    const draft = await createDraft('Asunto', 'Texto');
    await prisma.communicationEvent.create({
      data: { draftId: draft.id, type: 'SENT', providerMessageId: 'c1' },
    });
    fake.add(msg({ id: 'c1', from: ME, to: 'jobs@acme-sync.test', subject: 'Asunto', body: 'Texto' }));

    await service.sync();
    await prisma.mailAccount.update({ where: { id: accountId }, data: { historyId: null } });
    await service.sync();

    const stored = await prisma.mailMessage.findUniqueOrThrow({ where: { gmailMessageId: 'c1' } });
    expect(stored).toMatchObject({ direction: 'OUTBOUND', sentVia: 'BACKEND', draftId: draft.id });
    expect(await prisma.communicationEvent.count({ where: { draftId: draft.id, type: 'SENT' } })).toBe(1);
  });

  it('WorkerModule compiles with the mail sync worker wired in', async () => {
    const ref = await Test.createTestingModule({ imports: [WorkerModule] }).compile();
    expect(ref.get(MailSyncService, { strict: false })).toBeInstanceOf(MailSyncService);
    expect(ref.get(InterviewRemindersWorkerService, { strict: false })).toBeInstanceOf(InterviewRemindersWorkerService);
    await ref.close();
  });

  it('OUTBOUND matching an approved draft by hash is MCP, creates SENT once and advances the application', async () => {
    const company = await prisma.company.findFirstOrThrow({ where: { domain: 'acme-sync.test' } });
    const source = await prisma.jobSource.create({
      data: { name: 'Acme Sync Source', path: 'PORTAL', access: 'API' },
    });
    const job = await prisma.jobOpportunity.create({
      data: { companyId: company.id, sourceId: source.id, title: 'Dev', originalUrl: 'https://acme-sync.test/j/1' },
    });
    const application = await prisma.application.create({
      data: { targetType: 'JOB_OPPORTUNITY', jobOpportunityId: job.id },
    });
    const draft = await createDraft('Interés en Acme', 'Hola,\nme interesa.', true, job.id);
    const unapproved = await createDraft('Otro', 'Otro texto', false);
    fake.add(msg({ id: 'd1', from: ME, to: 'jobs@acme-sync.test', subject: 'Interés en Acme', body: 'Hola,\r\nme interesa.\r\n' }));
    fake.add(msg({ id: 'd2', from: ME, to: 'jobs@acme-sync.test', subject: 'Otro', body: 'Otro texto' }));

    const result = await service.sync();
    await prisma.mailAccount.update({ where: { id: accountId }, data: { historyId: '100' } });
    await service.sync();

    expect(result).toMatchObject({ events: 1 });
    const d1 = await prisma.mailMessage.findUniqueOrThrow({ where: { gmailMessageId: 'd1' } });
    expect(d1).toMatchObject({ sentVia: 'MCP', draftId: draft.id });
    const d2 = await prisma.mailMessage.findUniqueOrThrow({ where: { gmailMessageId: 'd2' } });
    expect(d2).toMatchObject({ sentVia: 'MANUAL_GMAIL', draftId: null });
    const sent = await prisma.communicationEvent.findMany({ where: { draftId: draft.id, type: 'SENT' } });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ providerMessageId: 'd1', detail: { sentVia: 'MCP' } });
    expect(await prisma.communicationEvent.count({ where: { draftId: unapproved.id } })).toBe(0);
    expect((await prisma.application.findUniqueOrThrow({ where: { id: application.id } })).stage).toBe('SENT');
  });

  it('two drafts with the same recipient and content: prefers the one with an MCP SEND_ATTEMPT of a used approval', async () => {
    const older = await createDraft('Igual', 'Mismo cuerpo', true);
    const newer = await createDraft('Igual', 'Mismo cuerpo', true);
    const approval = await prisma.outreachApproval.findFirstOrThrow({ where: { draftId: older.id } });
    await prisma.communicationEvent.create({
      data: { draftId: older.id, approvalId: approval.id, type: 'SEND_ATTEMPT', detail: { via: 'MCP', approvalId: approval.id } },
    });
    fake.add(msg({ id: 'dup1', from: ME, to: 'jobs@acme-sync.test', subject: 'Igual', body: 'Mismo cuerpo' }));

    await service.sync();

    const m = await prisma.mailMessage.findUniqueOrThrow({ where: { gmailMessageId: 'dup1' } });
    expect(m).toMatchObject({ sentVia: 'MCP', draftId: older.id });
    expect(await prisma.communicationEvent.count({ where: { draftId: newer.id, type: 'SENT' } })).toBe(0);
  });

  it('a later rejected MCP SEND_ATTEMPT (approvalId null) does not hide the authorized one', async () => {
    const older = await createDraft('Igual2', 'Mismo cuerpo 2', true);
    const newer = await createDraft('Igual2', 'Mismo cuerpo 2', true);
    const approval = await prisma.outreachApproval.findFirstOrThrow({ where: { draftId: older.id } });
    await prisma.communicationEvent.create({
      data: { draftId: older.id, approvalId: approval.id, type: 'SEND_ATTEMPT', occurredAt: new Date(Date.now() - 60_000), detail: { via: 'MCP', approvalId: approval.id } },
    });
    await prisma.communicationEvent.create({
      data: { draftId: older.id, type: 'SEND_ATTEMPT', detail: { via: 'MCP', rejected: true, reason: 'no_valid_approval' } },
    });
    fake.add(msg({ id: 'dup2', from: ME, to: 'jobs@acme-sync.test', subject: 'Igual2', body: 'Mismo cuerpo 2' }));

    await service.sync();

    const m = await prisma.mailMessage.findUniqueOrThrow({ where: { gmailMessageId: 'dup2' } });
    expect(m).toMatchObject({ sentVia: 'MCP', draftId: older.id });
    expect(await prisma.communicationEvent.count({ where: { draftId: newer.id, type: 'SENT' } })).toBe(0);
  });

  it('a draft edited after its approval and sent by hand is MANUAL_GMAIL without SENT', async () => {
    const draft = await createDraft('Asunto', 'Versión 1');
    await prisma.outreachDraft.update({
      where: { id: draft.id },
      data: { body: 'Versión 2', contentHash: hashOf('Versión 2'), version: 2 },
    });
    fake.add(msg({ id: 'v2', from: ME, to: 'jobs@acme-sync.test', subject: 'Asunto', body: 'Versión 2' }));

    await service.sync();

    const stored = await prisma.mailMessage.findUniqueOrThrow({ where: { gmailMessageId: 'v2' } });
    expect(stored).toMatchObject({ sentVia: 'MANUAL_GMAIL', draftId: null });
    expect(await prisma.communicationEvent.count({ where: { draftId: draft.id } })).toBe(0);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'mail.sync_unapproved_send' } });
    expect(audit?.after).toMatchObject({ draftId: draft.id, gmailMessageId: 'v2' });
  });

  it('a reply older than the draft send creates no REPLY_RECEIVED', async () => {
    const draft = await createDraft('Asunto', 'Texto');
    await prisma.communicationEvent.create({ data: { draftId: draft.id, type: 'SENT', providerMessageId: 'p2' } });
    fake.add(msg({ id: 'p1', threadId: 'tp', date: 'Mon, 13 Nov 2026 10:00:00 +0000' }));
    fake.add(msg({ id: 'p2', threadId: 'tp', from: ME, to: 'jobs@acme-sync.test', subject: 'Asunto', body: 'Texto' }));

    await service.sync();

    expect(await prisma.communicationEvent.count({ where: { type: 'REPLY_RECEIVED' } })).toBe(0);
  });

  it('a reply after original + follow-up is attributed only to the follow-up', async () => {
    const original = await createDraft('Asunto', 'Original');
    const followUp = await createDraft('Re: Asunto', 'Seguimiento');
    await prisma.communicationEvent.create({ data: { draftId: original.id, type: 'SENT', providerMessageId: 'q1' } });
    await prisma.communicationEvent.create({ data: { draftId: followUp.id, type: 'SENT', providerMessageId: 'q2' } });
    fake.add(msg({ id: 'q1', threadId: 'tq', from: ME, to: 'jobs@acme-sync.test', body: 'Original' }));
    fake.add(msg({ id: 'q2', threadId: 'tq', from: ME, to: 'jobs@acme-sync.test', body: 'Seguimiento', date: 'Wed, 15 Nov 2026 10:00:00 +0000' }));
    fake.add(msg({ id: 'q3', threadId: 'tq', date: 'Thu, 16 Nov 2026 10:00:00 +0000' }));

    await service.sync();

    const replies = await prisma.communicationEvent.findMany({ where: { type: 'REPLY_RECEIVED' } });
    expect(replies.map((r) => r.draftId)).toEqual([followUp.id]);
  });

  it('INBOUND reply in a draft thread creates REPLY_RECEIVED exactly once', async () => {
    const draft = await createDraft('Asunto', 'Texto');
    await prisma.communicationEvent.create({
      data: { draftId: draft.id, type: 'SENT', providerMessageId: 'e1' },
    });
    fake.add(msg({ id: 'e1', threadId: 'te', from: ME, to: 'jobs@acme-sync.test', subject: 'Asunto', body: 'Texto' }));
    fake.add(msg({ id: 'e2', threadId: 'te', subject: 'Re: Asunto', date: 'Wed, 15 Nov 2026 10:00:00 +0000', unread: true }));

    await service.sync();
    await prisma.mailAccount.update({ where: { id: accountId }, data: { historyId: '100' } });
    await service.sync();

    const replies = await prisma.communicationEvent.findMany({ where: { draftId: draft.id, type: 'REPLY_RECEIVED' } });
    expect(replies).toHaveLength(1);
    expect(replies[0].detail).toMatchObject({ gmailMessageId: 'e2' });
  });

  it('falls back to a full 90-day load when history returns 404', async () => {
    fake.add(msg({ id: 'f1' }));
    await prisma.mailAccount.update({ where: { id: accountId }, data: { historyId: '5' } });
    fake.historyError = Object.assign(new Error('Requested entity was not found.'), { code: 404 });

    const result = await service.sync();

    expect(result).toMatchObject({ status: 'COMPLETED', mode: 'FULL', stored: 1 });
    expect(fake.calls.history).toBe(1);
    expect(fake.calls.list).toBe(1);
    expect((await prisma.mailAccount.findUniqueOrThrow({ where: { id: accountId } })).historyId).toBe('101');
  });

  it('marks the account EXPIRED on invalid_grant without throwing', async () => {
    fake.add(msg({ id: 'g1' }));
    fake.getError = Object.assign(new Error('invalid_grant'), {
      response: { data: { error: 'invalid_grant' } },
    });

    await expect(service.sync()).resolves.toEqual({ status: 'EXPIRED' });

    const account = await prisma.mailAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.status).toBe('EXPIRED');
    expect(account.historyId).toBeNull();
    expect(await prisma.mailMessage.count()).toBe(0);
  });

  it('a transient message failure advances historyId and is retried next sync', async () => {
    fake.add(msg({ id: 'h1' }));
    fake.failIds.set('h1', 1);
    const failed = await service.sync();
    expect(failed).toMatchObject({ status: 'COMPLETED', errors: 1, stored: 0 });
    expect((await prisma.mailAccount.findUniqueOrThrow({ where: { id: accountId } })).historyId).toBe('101');
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'mail.sync_message_failed' } });
    expect(audit?.after).toMatchObject({ gmailMessageId: 'h1', attempt: 1 });

    const retried = await service.sync();
    expect(retried).toMatchObject({ errors: 0, stored: 1 });
    expect(await prisma.mailMessage.count({ where: { gmailMessageId: 'h1' } })).toBe(1);
  });

  it('a permanent message failure is abandoned after 3 attempts', async () => {
    fake.add(msg({ id: 'k1' }));
    fake.failIds.set('k1', Infinity);
    for (let i = 0; i < 5; i++) await service.sync();

    expect(fake.calls.get).toBe(3);
    expect(await prisma.auditEvent.count({ where: { action: 'mail.sync_message_failed' } })).toBe(3);
    const abandoned = await prisma.auditEvent.findMany({ where: { action: 'mail.sync_message_abandoned' } });
    expect(abandoned).toHaveLength(1);
    expect(abandoned[0].after).toMatchObject({ gmailMessageId: 'k1' });
    expect((await prisma.mailAccount.findUniqueOrThrow({ where: { id: accountId } })).historyId).toBe('101');
  });

  describe('baja automática (B1-S4, AC7)', () => {
    const dnc = () => prisma.doNotContact.findMany();
    const queueFor = async (status: 'QUEUED' | 'SENT' = 'QUEUED') => {
      const draft = await createDraft('Cola', 'Texto en cola', false);
      return prisma.queuedSend.create({
        data: { draftId: draft.id, status, notBefore: new Date(Date.now() + 3600_000), reason: 'rate_limited_daily', approvalId: (await prisma.outreachApproval.findFirstOrThrow({ where: { draftId: draft.id } })).id },
      });
    };
    const cleanDnc = async () => {
      await prisma.queuedSend.deleteMany();
      await prisma.doNotContact.deleteMany();
      await prisma.notification.deleteMany({ where: { dedupeKey: { startsWith: 'unsubscribe:' } } });
      await prisma.auditEvent.deleteMany({ where: { action: 'do_not_contact.added' } });
    };
    beforeEach(cleanDnc);
    afterAll(cleanDnc);

    it('un entrante con BAJA en su texto propio añade al remitente (UNSUBSCRIBE, SYSTEM), audita, notifica y cancela lo encolado', async () => {
      const queued = await queueFor();
      fake.add(msg({ id: 'u1', body: 'BAJA\n\nEl lun, 3 nov 2026, Ana <jobs@acme-sync.test> escribió:\n> hola' }));
      await service.sync();

      const rows = await dnc();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'EMAIL', value: 'jobs@acme-sync.test', reason: 'UNSUBSCRIBE', createdBy: 'SYSTEM' });
      expect(await prisma.auditEvent.count({ where: { action: 'do_not_contact.added', entityId: rows[0].id } })).toBe(1);
      const note = await prisma.notification.findFirstOrThrow({ where: { dedupeKey: 'unsubscribe:u1' } });
      expect(note.title).toContain('jobs@acme-sync.test');
      expect(note.title).toContain('pidió no ser contactado');
      expect(note.body).toContain('Configuración');
      expect(await prisma.queuedSend.findUniqueOrThrow({ where: { id: queued.id } })).toMatchObject({ status: 'CANCELLED', cancelReason: 'do_not_contact' });
      // El mensaje se guarda igual (es dato de la bandeja).
      expect(await prisma.mailMessage.count({ where: { gmailMessageId: 'u1' } })).toBe(1);
    });

    it('si el texto sale solo en la cita (>, «escribió:») no hay baja', async () => {
      const queued = await queueFor();
      fake.add(msg({ id: 'u2', body: 'Gracias, hablamos.\n\n> Si no deseas recibir más correos míos, responde BAJA.' }));
      fake.add(msg({ id: 'u3', body: 'Perfecto.\n\nEl lun, 3 nov 2026, Ana <a@acme-sync.test> escribió:\nresponde BAJA para no recibir más' }));
      await service.sync();
      expect(await dnc()).toHaveLength(0);
      expect((await prisma.queuedSend.findUniqueOrThrow({ where: { id: queued.id } })).status).toBe('QUEUED');
    });

    it('un saliente nuestro con esas palabras no cuenta (solo entrantes)', async () => {
      fake.add(msg({ id: 'u4', from: ME, to: 'jobs@acme-sync.test', body: 'responde BAJA si no quieres más' }));
      await service.sync();
      expect(await dnc()).toHaveLength(0);
    });

    it('falso positivo aceptado: «no me escribas más tarde que…» se trata como baja (reversible)', async () => {
      fake.add(msg({ id: 'u5', body: 'Por favor no me escribas más tarde que las 18:00.' }));
      await service.sync();
      expect(await dnc()).toHaveLength(1);
    });

    it('idempotente: otro mensaje de baja o reprocesar no duplica entrada ni notificación; si ya estaba, igualmente cancela la cola', async () => {
      fake.add(msg({ id: 'u6', body: 'BAJA' }));
      await service.sync();
      const queued = await queueFor();
      fake.add(msg({ id: 'u7', body: 'unsubscribe me please', date: 'Wed, 15 Nov 2026 10:00:00 +0000' }));
      await prisma.mailAccount.update({ where: { id: accountId }, data: { historyId: '100' } });
      await service.sync();
      expect(await dnc()).toHaveLength(1);
      expect(await prisma.auditEvent.count({ where: { action: 'do_not_contact.added' } })).toBe(1);
      // Un aviso por mensaje (dedupeKey): el segundo dice que ya estaba en la lista.
      const notes = await prisma.notification.findMany({ where: { dedupeKey: { startsWith: 'unsubscribe:' } }, orderBy: { dedupeKey: 'asc' } });
      expect(notes.map((n) => n.dedupeKey)).toEqual(['unsubscribe:u6', 'unsubscribe:u7']);
      expect(notes[1].title).toContain('ya estaba en la lista');
      expect((await prisma.queuedSend.findUniqueOrThrow({ where: { id: queued.id } })).cancelReason).toBe('do_not_contact');
    });

    it('no toca envíos ya enviados ni los de otros destinatarios', async () => {
      const done = await queueFor('SENT');
      fake.add(msg({ id: 'u8', body: 'BAJA' }));
      await service.sync();
      expect((await prisma.queuedSend.findUniqueOrThrow({ where: { id: done.id } })).status).toBe('SENT');
    });

    const LINE = 'Si no deseas recibir más correos míos, responde con la palabra BAJA y no volveré a escribirte.';

    it('respuesta positiva desde Outlook (cita con nuestra línea de baja): NO es baja', async () => {
      const body = `Gracias, me interesa. Hablamos el martes.\n\n________________________________\nDe: Alejandro <me@gmail.com>\nEnviado: lunes, 3 de noviembre de 2026 10:00\nPara: Ana <jobs@acme-sync.test>\nAsunto: Backend\n\nHola, me interesa.\n\n${LINE}`;
      fake.add(msg({ id: 'o1', body }));
      await service.sync();
      expect(await dnc()).toHaveLength(0);
      expect(await prisma.mailMessage.count({ where: { gmailMessageId: 'o1' } })).toBe(1);
    });

    it('nuestra línea (la configurada) pegada sin marcas de cita tampoco cuenta; una línea ANTIGUA guardada en un borrador, tampoco', async () => {
      const draft = await createDraft('Viejo', `Hola\n\nResponde BAJA para no recibir más.`, false);
      await prisma.outreachDraft.update({ where: { id: draft.id }, data: { unsubscribeLine: 'Responde BAJA para no recibir más.' } });
      fake.add(msg({ id: 'o2', body: `Perfecto.\n${LINE.replace(', responde', ',\nresponde')}` }));
      fake.add(msg({ id: 'o3', body: 'Vale.\nResponde BAJA para\nno recibir más.' }));
      await service.sync();
      expect(await dnc()).toHaveLength(0);
    });

    it('BAJA del contacto encima de la cita de Outlook sí es baja', async () => {
      fake.add(msg({ id: 'o4', body: `BAJA\n\n________________________________\nDe: A <a@x.com>\nEnviado: lunes\nPara: B <b@x.com>\n\n${LINE}` }));
      await service.sync();
      expect(await dnc()).toHaveLength(1);
    });

    it('sin text/plain usa el HTML como texto: detecta la baja del contacto, no la del blockquote', async () => {
      fake.add(msg({ id: 'h1', body: '', html: '<div>Gracias, hablamos</div><blockquote>Responde BAJA para no recibir más</blockquote>' }));
      await service.sync();
      expect(await dnc()).toHaveLength(0);
      fake.add(msg({ id: 'h2', body: '', html: '<div>Por favor, <b>BAJA</b>&nbsp;ya</div><div class="gmail_quote">On Mon wrote:<br>hola</div>' }));
      await service.sync();
      expect(await dnc()).toHaveLength(1);
    });

    it('altas simultáneas del mismo remitente: una sola fila y una sola auditoría', async () => {
      const dncService = (service as unknown as { doNotContact: { add: (i: object, a: string, id: string) => Promise<unknown> } }).doNotContact;
      const input = { value: 'jobs@acme-sync.test', kind: 'EMAIL', reason: 'UNSUBSCRIBE' };
      await Promise.all([1, 2, 3, 4].map(() => dncService.add(input, 'SYSTEM', 'mail-sync')));
      expect(await dnc()).toHaveLength(1);
      expect(await prisma.auditEvent.count({ where: { action: 'do_not_contact.added' } })).toBe(1);
    });

    it('un correo normal no añade nada', async () => {
      fake.add(msg({ id: 'u9', body: 'Hola, me interesa. ¿Hablamos el martes?' }));
      await service.sync();
      expect(await dnc()).toHaveLength(0);
    });
  });
  describe('detección de entrevistas (B5-S2, AC6)', () => {
    const clean = async () => {
      await prisma.interviewProposal.deleteMany({ where: { gmailMessageId: { startsWith: 'iv' } } });
      await prisma.notification.deleteMany({ where: { dedupeKey: { startsWith: 'interview-proposal:iv' } } });
      await prisma.auditEvent.deleteMany({ where: { action: 'interview.proposal_created' } });
    };
    beforeEach(clean);
    afterAll(clean);

    const addApplication = async (stage: 'SENT' | 'REJECTED' = 'SENT', url = 'https://acme-sync.test/jobs/1') => {
      const company = await prisma.company.findFirstOrThrow({ where: { domain: 'acme-sync.test' } });
      const source = (await prisma.jobSource.findFirst({ where: { name: 'Acme Sync Source' } })) ??
        (await prisma.jobSource.create({ data: { name: 'Acme Sync Source', path: 'PORTAL', access: 'API' } }));
      const opp = await prisma.jobOpportunity.create({ data: { companyId: company.id, sourceId: source.id, title: 'Dev', originalUrl: url } });
      return prisma.application.create({ data: { targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opp.id, stage } });
    };

    it('un entrante con entrevista y fecha crea una propuesta PENDING (sin entrevista), sugiere la única candidatura activa, notifica y es idempotente', async () => {
      const app = await addApplication();
      await addApplication('REJECTED', 'https://acme-sync.test/jobs/2');
      fake.add(msg({ id: 'iv1', subject: 'Entrevista Dev', body: 'Hola, te proponemos una entrevista el 15 de diciembre de 2099 a las 10:30 por https://meet.google.com/abc-defg-hij' }));
      await service.sync();
      await service.sync();

      const rows = await prisma.interviewProposal.findMany({ where: { gmailMessageId: 'iv1' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'PENDING', interviewerName: 'Ana', suggestedApplicationId: app.id, type: 'VIDEO', interviewerEmail: 'jobs@acme-sync.test', interviewId: null });
      expect(rows[0].companyId).not.toBeNull();
      expect(rows[0].startsAt?.toISOString()).toBe('2099-12-15T09:30:00.000Z');
      expect(await prisma.interview.count({ where: { applicationId: app.id } })).toBe(0);
      expect(await prisma.notification.count({ where: { dedupeKey: 'interview-proposal:iv1', kind: 'INTERVIEW' } })).toBe(1);
      expect(await prisma.auditEvent.count({ where: { action: 'interview.proposal_created', entityId: rows[0].id } })).toBe(1);
    });

    it('con varias candidaturas activas no sugiere ninguna', async () => {
      await addApplication();
      await addApplication('SENT', 'https://acme-sync.test/jobs/3');
      fake.add(msg({ id: 'iv2', subject: 'Interview', body: 'We would like to interview you on December 17, 2099 at 3:30 PM.' }));
      await service.sync();
      const row = await prisma.interviewProposal.findFirstOrThrow({ where: { gmailMessageId: 'iv2' } });
      expect(row.suggestedApplicationId).toBeNull();
    });

    it('newsletters, entrevista sin fecha y mensajes salientes no crean propuesta', async () => {
      fake.add(msg({ id: 'iv3', subject: 'Tips', body: 'Prepara tu entrevista: webinar el 15 de diciembre de 2099 a las 18:00. Para darte de baja pulsa aquí.' }));
      fake.add(msg({ id: 'iv4', body: 'Queremos hacerte una entrevista, ¿cuándo puedes?' }));
      fake.add(msg({ id: 'iv5', from: ME, to: 'jobs@acme-sync.test', subject: 'Entrevista', body: 'Entrevista el 15 de diciembre de 2099 a las 10:30' }));
      await service.sync();
      expect(await prisma.interviewProposal.count({ where: { gmailMessageId: { startsWith: 'iv' } } })).toBe(0);
      expect(await prisma.mailMessage.count()).toBe(3);
    });

    it('un fallo del detector no rompe la sincronización', async () => {
      const proposals = service['interviewProposals'];
      vi.spyOn(proposals, 'createFromMail').mockRejectedValueOnce(new Error('boom'));
      fake.add(msg({ id: 'iv6', subject: 'Entrevista', body: 'Entrevista el 15 de diciembre de 2099 a las 10:30' }));
      const r = await service.sync();
      expect(r).toMatchObject({ status: 'COMPLETED', stored: 1, errors: 0 });
      expect(await prisma.mailMessage.count({ where: { gmailMessageId: 'iv6' } })).toBe(1);
    });
  });
});
