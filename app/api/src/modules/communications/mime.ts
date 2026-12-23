import { randomBytes } from 'node:crypto';
import { MailSendError } from './mail-sender.js';

export interface MimeMessageInput {
  from: string;
  to: string;
  subject: string;
  body: string;
  // Message-ID propio (sin <>): permite localizar el correo en Enviados.
  messageId?: string;
  // Opcionales: sin ellos la salida es el text/plain de siempre.
  html?: string;
  attachments?: MimeAttachment[];
}

export interface MimeAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

const NON_ASCII_OR_CTRL = /[^\x20-\x7e]/;

// RFC 2047: encoded-words de como máximo 75 caracteres; se parte por
// caracteres completos (nunca a mitad de un code point UTF-8).
export function encodeHeaderWord(value: string): string {
  if (!NON_ASCII_OR_CTRL.test(value)) return value;
  const words: string[] = [];
  let chunk = '';
  for (const ch of value) {
    if (Buffer.byteLength(chunk + ch, 'utf8') > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words
    .map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`)
    .join('\r\n ');
}

function assertHeaderSafe(name: string, value: string) {
  if (/[\r\n]/.test(value))
    throw new Error(`invalid ${name} header: contains CR/LF`);
}

// Exactamente UNA dirección desnuda (sin nombre, listas ni '<>').
const SINGLE_ADDRESS = /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]+$/;

function b64Lines(buf: Buffer): string {
  return (buf.toString('base64').match(/.{1,76}/g) ?? []).join('\r\n');
}

function newBoundary(prefix: string, parts: string[]): string {
  for (;;) {
    const b = `${prefix}_${randomBytes(18).toString('hex')}`;
    if (!parts.some((p) => p.includes(b))) return b;
  }
}

const CONTENT_TYPE = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/;

// Parte de adjunto: name (RFC 2047) y filename* (RFC 2231) si no es ASCII.
function attachmentPart(a: MimeAttachment): string {
  assertHeaderSafe('Content-Type', a.contentType);
  assertHeaderSafe('filename', a.filename);
  if (!CONTENT_TYPE.test(a.contentType)) throw new Error('invalid attachment Content-Type');
  if (!a.filename || /["\\/]/.test(a.filename) || /[\x00-\x1f\x7f]/.test(a.filename)) {
    throw new Error('invalid attachment filename');
  }
  const ascii = !NON_ASCII_OR_CTRL.test(a.filename);
  return [
    `Content-Type: ${a.contentType};${sep(param('name', a.filename, ascii))}`,
    `Content-Disposition: attachment;${sep(param('filename', a.filename, ascii))}`,
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(a.content),
  ].join('\r\n');
}

const sep = (p: string) => (p.includes('\r\n') ? `\r\n ${p}` : ` ${p}`);

// Parámetro MIME: ASCII entre comillas; si no, solo RFC 2231 (name*=UTF-8''…), con
// continuaciones (name*0*=…) plegadas cuando no cabe en una línea de 78.
function param(name: string, value: string, ascii: boolean): string {
  if (ascii) return `${name}="${value}"`;
  const units = [...value].map((ch) =>
    encodeURIComponent(ch).replace(/['()*!~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
  );
  const whole = `${name}*=UTF-8''${units.join('')}`;
  if (whole.length <= 56) return whole;
  const chunks: string[] = [];
  let cur = '';
  for (const u of units) {
    if (cur.length + u.length > 40) {
      chunks.push(cur);
      cur = '';
    }
    cur += u;
  }
  if (cur) chunks.push(cur);
  return chunks
    .map((c, i) => `${name}*${i}*=${i === 0 ? "UTF-8''" : ''}${c}`)
    .join(';\r\n ');
}

function textPart(type: 'plain' | 'html', text: string): string {
  return [
    `Content-Type: text/${type}; charset="UTF-8"`,
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8')),
  ].join('\r\n');
}

function multipart(subtype: 'alternative' | 'mixed', parts: string[]) {
  const boundary = newBoundary(`=_fw_${subtype}`, parts);
  const body = [
    ...parts.flatMap((p) => [`--${boundary}`, p]),
    `--${boundary}--`,
  ].join('\r\n');
  return { contentType: `multipart/${subtype}; boundary="${boundary}"`, body };
}

// Mensaje RFC 2822 text/plain en UTF-8, cuerpo en base64 (líneas de 76); con html pasa a
// multipart/alternative y con adjuntos a multipart/mixed.
export function buildMimeMessage(input: MimeMessageInput): string {
  assertHeaderSafe('From', input.from);
  assertHeaderSafe('To', input.to);
  assertHeaderSafe('Subject', input.subject);
  if (input.messageId !== undefined) {
    assertHeaderSafe('Message-ID', input.messageId);
    if (!/^[^\s<>@]+@[^\s<>@]+$/.test(input.messageId)) throw new Error('invalid Message-ID header');
  }
  if (!SINGLE_ADDRESS.test(input.to)) {
    throw new MailSendError(
      'INVALID_RECIPIENT',
      'recipient must be exactly one email address',
    );
  }
  const hasAttachments = (input.attachments?.length ?? 0) > 0;
  if (input.html !== undefined || hasAttachments) {
    let ctype: string;
    let content: string;
    if (input.html !== undefined) {
      const alt = multipart('alternative', [textPart('plain', input.body), textPart('html', input.html)]);
      ctype = alt.contentType;
      content = alt.body;
      if (hasAttachments) {
        const inner = `Content-Type: ${alt.contentType}\r\n\r\n${alt.body}`;
        const mixed = multipart('mixed', [inner, ...(input.attachments ?? []).map(attachmentPart)]);
        ctype = mixed.contentType;
        content = mixed.body;
      }
    } else {
      const mixed = multipart('mixed', [
        textPart('plain', input.body),
        ...(input.attachments ?? []).map(attachmentPart),
      ]);
      ctype = mixed.contentType;
      content = mixed.body;
    }
    return [
      `From: ${input.from}`,
      `To: ${input.to}`,
      ...(input.messageId ? [`Message-ID: <${input.messageId}>`] : []),
      `Subject: ${encodeHeaderWord(input.subject)}`,
      'MIME-Version: 1.0',
      `Content-Type: ${ctype}`,
      '',
      content,
    ].join('\r\n');
  }
  const body = input.body.replace(/\r?\n/g, '\r\n');
  const encodedBody = (
    Buffer.from(body, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g) ?? []
  ).join('\r\n');
  return [
    `From: ${input.from}`,
    `To: ${input.to}`,
    ...(input.messageId ? [`Message-ID: <${input.messageId}>`] : []),
    `Subject: ${encodeHeaderWord(input.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodedBody,
  ].join('\r\n');
}
