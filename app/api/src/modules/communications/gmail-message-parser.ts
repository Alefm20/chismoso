import type { gmail_v1 } from 'googleapis';
import { normalizeEmail } from './mail-contacts.service.js';

export interface ParsedGmailMessage {
  gmailMessageId: string;
  gmailThreadId: string;
  from: string | null;
  // Nombre visible de «Nombre <a@b>»; null si no lo hay.
  fromName: string | null;
  to: string[];
  cc: string[];
  subject: string;
  snippet: string;
  bodyText: string;
  bodyHtml: string | null;
  attachmentNames: string[];
  sentAt: Date;
  unread: boolean;
}

export function parseDisplayName(header: string | null | undefined): string | null {
  const m = header ? /^\s*"?([^"<>]+?)"?\s*<[^<>]+>/.exec(header) : null;
  const name = m?.[1].trim();
  return name && !name.includes('@') ? name.slice(0, 200) : null;
}

// Parte una cabecera de direcciones por comas fuera de comillas/<>, y extrae
// la dirección de "Nombre <a@b>" o de una dirección suelta. Normalizadas.
export function parseAddressList(header: string | null | undefined): string[] {
  if (!header) return [];
  const items: string[] = [];
  let current = '';
  let quoted = false;
  let angle = 0;
  for (const ch of header) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '<') angle++;
    else if (!quoted && ch === '>') angle = Math.max(0, angle - 1);
    if (ch === ',' && !quoted && angle === 0) {
      items.push(current);
      current = '';
    } else current += ch;
  }
  items.push(current);
  const out: string[] = [];
  for (const item of items) {
    const angleMatch = /<([^<>]+)>/.exec(item);
    const raw = angleMatch ? angleMatch[1] : item.replace(/"[^"]*"/g, '');
    const email = normalizeEmail(raw);
    if (email && !/\s/.test(email)) out.push(email);
  }
  return out;
}

function decode(data: string | null | undefined): string {
  return data ? Buffer.from(data, 'base64url').toString('utf8') : '';
}

interface Collected {
  text: string[];
  html: string[];
  attachments: string[];
}

function walk(part: gmail_v1.Schema$MessagePart, acc: Collected) {
  if (part.filename) {
    acc.attachments.push(part.filename);
    return;
  }
  const mime = (part.mimeType ?? '').toLowerCase();
  if (part.parts?.length) {
    for (const child of part.parts) walk(child, acc);
    return;
  }
  if (mime === 'text/plain') acc.text.push(decode(part.body?.data));
  else if (mime === 'text/html') acc.html.push(decode(part.body?.data));
}

export function parseGmailMessage(msg: gmail_v1.Schema$Message): ParsedGmailMessage {
  const headers = msg.payload?.headers ?? [];
  const header = (name: string) =>
    headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? undefined;

  const acc: Collected = { text: [], html: [], attachments: [] };
  if (msg.payload) walk(msg.payload, acc);

  const dateHeader = header('Date');
  const parsedDate = dateHeader ? new Date(dateHeader) : null;
  const sentAt =
    parsedDate && !Number.isNaN(parsedDate.getTime())
      ? parsedDate
      : new Date(Number(msg.internalDate ?? Date.now()));

  return {
    gmailMessageId: msg.id ?? '',
    gmailThreadId: msg.threadId ?? '',
    from: parseAddressList(header('From'))[0] ?? null,
    fromName: parseDisplayName(header('From')),
    to: parseAddressList(header('To')),
    cc: parseAddressList(header('Cc')),
    subject: header('Subject') ?? '',
    snippet: msg.snippet ?? '',
    bodyText: acc.text.join('\n'),
    bodyHtml: acc.html.length ? acc.html.join('\n') : null,
    attachmentNames: acc.attachments,
    sentAt,
    unread: (msg.labelIds ?? []).includes('UNREAD'),
  };
}
