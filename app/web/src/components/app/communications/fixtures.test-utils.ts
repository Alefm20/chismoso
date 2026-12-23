import type { MailContact, MailMessage, MailMessageDetail } from "@/lib/api/mail-types"

export function contact(overrides: Partial<MailContact> = {}): MailContact {
  return {
    id: "c1",
    email: "ana@acme.com",
    companyId: "co1",
    companyName: "Acme",
    contactChannelId: "ch1",
    personName: "Ana",
    role: "CTO",
    lastMessageAt: "2026-11-19T10:00:00.000Z",
    unreadCount: 0,
    lastMessage: {
      subject: "Hola",
      snippet: "Gracias por escribir",
      direction: "INBOUND",
      sentAt: "2026-11-19T10:00:00.000Z",
    },
    pendingDrafts: 0,
    ...overrides,
  }
}

export function message(overrides: Partial<MailMessage> = {}): MailMessage {
  return {
    id: "m1",
    direction: "INBOUND",
    sentVia: null,
    subject: "Entrevista",
    snippet: "¿Te viene bien el martes?",
    fromAddress: "ana@acme.com",
    toAddresses: ["yo@example.com"],
    sentAt: "2026-11-19T10:00:00.000Z",
    readAt: null,
    gmailThreadId: "t1",
    draftId: null,
    hasAttachments: false,
    ...overrides,
  }
}

export function messageDetail(overrides: Partial<MailMessageDetail> = {}): MailMessageDetail {
  const base = message()
  return {
    ...base,
    contactId: "c1",
    bodyText: "Texto plano",
    bodyHtml: null,
    attachmentNames: [],
    thread: [base],
    ...overrides,
  }
}
