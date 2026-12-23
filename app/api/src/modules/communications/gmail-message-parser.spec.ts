import type { gmail_v1 } from 'googleapis';
import { parseAddressList, parseGmailMessage } from './gmail-message-parser.js';

const b64u = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

describe('parseAddressList', () => {
  it('extracts addresses from "Name <a@b>" lists, quoted commas included', () => {
    expect(
      parseAddressList('"López, Ana" <Ana@Acme.test>, bob@acme.test, Equipo <jobs@acme.test>'),
    ).toEqual(['ana@acme.test', 'bob@acme.test', 'jobs@acme.test']);
  });

  it('returns [] for empty or missing headers', () => {
    expect(parseAddressList(undefined)).toEqual([]);
    expect(parseAddressList('')).toEqual([]);
  });
});

describe('parseGmailMessage', () => {
  it('decodes nested multipart base64url bodies, headers and attachment names', () => {
    const msg: gmail_v1.Schema$Message = {
      id: 'm1',
      threadId: 't1',
      snippet: 'Hola…',
      labelIds: ['INBOX', 'UNREAD'],
      internalDate: '1700000000000',
      payload: {
        mimeType: 'multipart/mixed',
        headers: [
          { name: 'From', value: 'Ana López <Ana@Acme.test>' },
          { name: 'to', value: 'Me <me@gmail.com>' },
          { name: 'Cc', value: 'rrhh@acme.test' },
          { name: 'Subject', value: 'Re: Candidatura ñ' },
          { name: 'Date', value: 'Tue, 14 Nov 2023 10:00:00 +0000' },
        ],
        parts: [
          {
            mimeType: 'multipart/alternative',
            parts: [
              { mimeType: 'text/plain', body: { data: b64u('Hola, ¿qué tal? ~~>>?') } },
              { mimeType: 'text/html', body: { data: b64u('<p>Hola</p>') } },
            ],
          },
          {
            mimeType: 'application/pdf',
            filename: 'oferta.pdf',
            body: { attachmentId: 'att1', size: 10 },
          },
        ],
      },
    };
    const parsed = parseGmailMessage(msg);
    expect(parsed).toEqual({
      gmailMessageId: 'm1',
      gmailThreadId: 't1',
      from: 'ana@acme.test',
      fromName: 'Ana López',
      to: ['me@gmail.com'],
      cc: ['rrhh@acme.test'],
      subject: 'Re: Candidatura ñ',
      snippet: 'Hola…',
      bodyText: 'Hola, ¿qué tal? ~~>>?',
      bodyHtml: '<p>Hola</p>',
      attachmentNames: ['oferta.pdf'],
      sentAt: new Date('2023-11-14T10:00:00Z'),
      unread: true,
    });
  });

  it('handles a single-part message and falls back to internalDate', () => {
    const parsed = parseGmailMessage({
      id: 'm2',
      threadId: 't2',
      internalDate: '1700000000000',
      payload: {
        mimeType: 'text/plain',
        headers: [{ name: 'From', value: 'x@y.test' }],
        body: { data: b64u('solo texto') },
      },
    });
    expect(parsed).toMatchObject({
      bodyText: 'solo texto',
      bodyHtml: null,
      subject: '',
      to: [],
      attachmentNames: [],
      unread: false,
      sentAt: new Date(1700000000000),
    });
  });
});
