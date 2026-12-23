import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { MailSyncService, type MailSyncResult } from './mail-sync.service.js';
import type { ListMailContactsQuery, ListMailMessagesQuery } from './mailbox.schemas.js';

const PENDING_STATUSES = ['DRAFT', 'PENDING_APPROVAL'] as const;

interface Cursor {
  t: string | null;
  id: string;
}

function encodeCursor(t: Date | null, id: string): string {
  return Buffer.from(JSON.stringify({ t: t?.toISOString() ?? null, id }), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): Cursor {
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    if (typeof value?.id !== 'string' || (value.t !== null && Number.isNaN(Date.parse(value.t)))) {
      throw new Error('bad cursor');
    }
    return value;
  } catch {
    throw new BadRequestException('invalid cursor');
  }
}

const summarySelect = {
  id: true,
  direction: true,
  sentVia: true,
  subject: true,
  snippet: true,
  fromAddress: true,
  toAddresses: true,
  sentAt: true,
  readAt: true,
  gmailThreadId: true,
  draftId: true,
  attachmentNames: true,
} satisfies Prisma.MailMessageSelect;

type SummaryRow = Prisma.MailMessageGetPayload<{ select: typeof summarySelect }>;

function toSummary({ attachmentNames, ...m }: SummaryRow) {
  return { ...m, hasAttachments: attachmentNames.length > 0 };
}

const contactInclude = {
  company: { select: { id: true, name: true, domain: true, website: true } },
  contactChannel: {
    select: {
      personName: true,
      role: true,
      _count: { select: { outreachDrafts: { where: { status: { in: [...PENDING_STATUSES] } } } } },
    },
  },
  messages: {
    take: 1,
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    select: { subject: true, snippet: true, direction: true, sentAt: true },
  },
} satisfies Prisma.MailContactInclude;

type ContactRow = Prisma.MailContactGetPayload<{ include: typeof contactInclude }>;

function toContactItem(c: ContactRow) {
  return {
    id: c.id,
    email: c.email,
    companyId: c.companyId,
    companyName: c.company?.name ?? null,
    contactChannelId: c.contactChannelId,
    personName: c.contactChannel?.personName ?? null,
    role: c.contactChannel?.role ?? null,
    lastMessageAt: c.lastMessageAt,
    unreadCount: c.unreadCount,
    lastMessage: c.messages[0] ?? null,
    pendingDrafts: c.contactChannel?._count.outreachDrafts ?? 0,
  };
}

// DEC-048/DEC-050: lectura de la bandeja (MailContact/MailMessage) que
// alimenta el worker de sincronización; solo PATCH read escribe.
@Injectable()
export class MailboxService {
  // Lock por proceso: evita dos POST /mail/sync simultáneos en la API. El
  // worker corre en otro proceso con su propio flag (MailSyncWorkerService);
  // un solape API↔worker sigue siendo posible y lo tolera MailSyncService
  // (gmailMessageId único, P2002 ignorado).
  private syncing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailSync: MailSyncService,
  ) {}

  async listContacts(query: ListMailContactsQuery) {
    const and: Prisma.MailContactWhereInput[] = [];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' as const };
      and.push({
        OR: [
          { email: contains },
          { company: { name: contains } },
          { contactChannel: { personName: contains } },
        ],
      });
    }
    if (query.filter === 'unread') and.push({ unreadCount: { gt: 0 } });
    if (query.filter === 'pending') {
      and.push({
        contactChannel: { outreachDrafts: { some: { status: { in: [...PENDING_STATUSES] } } } },
      });
    }
    if (query.cursor) {
      // Orden lastMessageAt desc nulls last, id asc.
      const c = decodeCursor(query.cursor);
      if (c.t === null) {
        and.push({ lastMessageAt: null, id: { gt: c.id } });
      } else {
        const t = new Date(c.t);
        and.push({
          OR: [
            { lastMessageAt: { lt: t } },
            { lastMessageAt: t, id: { gt: c.id } },
            { lastMessageAt: null },
          ],
        });
      }
    }

    const rows = await this.prisma.mailContact.findMany({
      where: { AND: and },
      include: contactInclude,
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toContactItem),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last.lastMessageAt, last.id) : null,
    };
  }

  async getContact(id: string) {
    const contact = await this.prisma.mailContact.findUnique({ where: { id }, include: contactInclude });
    if (!contact) throw new NotFoundException('mail contact not found');
    return { ...toContactItem(contact), company: contact.company };
  }

  async listMessages(contactId: string, query: ListMailMessagesQuery) {
    const exists = await this.prisma.mailContact.count({ where: { id: contactId } });
    if (!exists) throw new NotFoundException('mail contact not found');

    const where: Prisma.MailMessageWhereInput = { contactId };
    if (query.cursor) {
      // Orden sentAt desc, id desc.
      const c = decodeCursor(query.cursor);
      if (c.t === null) throw new BadRequestException('invalid cursor');
      const t = new Date(c.t);
      where.OR = [{ sentAt: { lt: t } }, { sentAt: t, id: { lt: c.id } }];
    }
    const rows = await this.prisma.mailMessage.findMany({
      where,
      select: summarySelect,
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toSummary),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last.sentAt, last.id) : null,
    };
  }

  async getMessage(id: string) {
    const message = await this.prisma.mailMessage.findUnique({ where: { id } });
    if (!message) throw new NotFoundException('mail message not found');
    const thread = await this.prisma.mailMessage.findMany({
      where: { contactId: message.contactId, gmailThreadId: message.gmailThreadId },
      select: summarySelect,
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    });
    const { attachmentNames, bodyText, bodyHtml, contactId, createdAt: _createdAt, gmailMessageId: _g, ...rest } = message;
    return {
      ...rest,
      hasAttachments: attachmentNames.length > 0,
      contactId,
      bodyText,
      bodyHtml,
      attachmentNames,
      thread: thread.map(toSummary),
    };
  }

  // Idempotente: solo cambia el contador si readAt cambió de verdad, y solo
  // para INBOUND; nunca deja unreadCount por debajo de 0.
  async markRead(id: string, read: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const message = await tx.mailMessage.findUnique({ where: { id }, select: { id: true, contactId: true, direction: true } });
      if (!message) throw new NotFoundException('mail message not found');
      const changed = await tx.mailMessage.updateMany({
        where: { id, readAt: read ? null : { not: null } },
        data: { readAt: read ? new Date() : null },
      });
      if (changed.count === 1 && message.direction === 'INBOUND') {
        if (read) {
          await tx.mailContact.updateMany({
            where: { id: message.contactId, unreadCount: { gt: 0 } },
            data: { unreadCount: { decrement: 1 } },
          });
        } else {
          await tx.mailContact.update({
            where: { id: message.contactId },
            data: { unreadCount: { increment: 1 } },
          });
        }
      }
      const updated = await tx.mailMessage.findUniqueOrThrow({ where: { id }, select: summarySelect });
      return toSummary(updated);
    });
  }

  async sync(): Promise<MailSyncResult> {
    if (this.syncing) throw new ConflictException('a mail sync is already running in this process');
    this.syncing = true;
    try {
      return await this.mailSync.sync();
    } finally {
      this.syncing = false;
    }
  }
}
