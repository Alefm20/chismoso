import type { PrismaService } from '../../core/prisma/prisma.service.js';
import type { MailAuthService } from '../mail-auth/mail-auth.service.js';
import { GmailMailSender } from './gmail-mail-sender.js';
import { MailSendError } from './mail-sender.js';

// Mock solo en la frontera Gmail: el objeto `gmail` que devuelve MailAuthService.
function setup(
  opts: {
    channel?: { type: string; value: string } | null;
    sendImpl?: () => unknown;
  } = {},
) {
  const messagesSend = vi.fn(
    opts.sendImpl ?? (async () => ({ data: { id: 'gm-1', threadId: 'th-1' } })),
  );
  const auth = {
    getAuthorizedGmail: vi.fn(async () => ({
      gmail: { users: { messages: { send: messagesSend } } },
      email: 'me@gmail.com',
      accountId: 'acc-1',
    })),
    markExpired: vi.fn(async () => undefined),
  };
  const prisma = {
    contactChannel: {
      findUnique: vi.fn(async () =>
        opts.channel === undefined
          ? { type: 'EMAIL', value: 'hiring@initech.example' }
          : opts.channel,
      ),
    },
  };
  const sender = new GmailMailSender(
    prisma as unknown as PrismaService,
    auth as unknown as MailAuthService,
  );
  return { sender, messagesSend, auth };
}

const input = {
  recipientChannelId: 'ch-1',
  recipientAddress: 'hiring@initech.example',
  subject: 'Interés',
  body: 'Hola',
  attachments: [],
};

describe('GmailMailSender · dirección aprobada (S10)', () => {
  it('si el canal cambió entre la guardia y el envío, no envía (INVALID_RECIPIENT)', async () => {
    const { sender, messagesSend } = setup({ channel: { type: 'EMAIL', value: 'otra@initech.example' } });
    await expect(sender.send(input)).rejects.toMatchObject({ code: 'INVALID_RECIPIENT' });
    expect(messagesSend).not.toHaveBeenCalled();
  });

  it('con la dirección igual (normalizada) envía a la dirección del veredicto', async () => {
    const { sender, messagesSend } = setup({ channel: { type: 'EMAIL', value: ' Hiring@Initech.example ' } });
    await sender.send(input);
    const raw = Buffer.from((messagesSend.mock.calls as any)[0][0].requestBody.raw, 'base64url').toString('utf8');
    expect(raw).toContain('To: hiring@initech.example');
  });
});

describe('GmailMailSender', () => {
  it('sends a base64url MIME message and returns Gmail id and threadId', async () => {
    const { sender, messagesSend } = setup();
    await expect(sender.send(input)).resolves.toEqual({
      providerMessageId: 'gm-1',
      threadId: 'th-1',
    });
    const call = (messagesSend.mock.calls[0] as unknown[])[0] as {
      userId: string;
      requestBody: { raw: string };
    };
    expect(call.userId).toBe('me');
    expect(call.requestBody.raw).not.toMatch(/[+/=]/);
    const mime = Buffer.from(call.requestBody.raw, 'base64url').toString(
      'utf8',
    );
    expect(mime).toContain('From: me@gmail.com');
    expect(mime).toContain('To: hiring@initech.example');
  });

  it('marks the account EXPIRED and throws ACCOUNT_EXPIRED on invalid_grant', async () => {
    const { sender, auth } = setup({
      sendImpl: async () => {
        throw Object.assign(new Error('invalid_grant'), {
          response: { data: { error: 'invalid_grant' } },
        });
      },
    });
    await expect(sender.send(input)).rejects.toMatchObject({
      code: 'ACCOUNT_EXPIRED',
    });
    expect(auth.markExpired).toHaveBeenCalledWith('acc-1');
  });

  // Clasificación: solo es REINTENTABLE lo que seguro no salió; DEFINITIVO los 4xx
  // restantes; DESCONOCIDO todo lo ambiguo (timeouts, resets, 5xx, sin código).
  const gaxios = (status: number, reason?: string) =>
    Object.assign(new Error(`http ${status}`), {
      code: String(status),
      response: { status, data: { error: { errors: reason ? [{ reason }] : [] } } },
    });
  it.each([
    ['ECONNREFUSED', Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), 'PROVIDER_ERROR'],
    ['ENOTFOUND', Object.assign(new Error('x'), { code: 'ENOTFOUND' }), 'PROVIDER_ERROR'],
    ['EAI_AGAIN', Object.assign(new Error('x'), { code: 'EAI_AGAIN' }), 'PROVIDER_ERROR'],
    ['429', gaxios(429), 'PROVIDER_ERROR'],
    ['403 rateLimitExceeded', gaxios(403, 'rateLimitExceeded'), 'PROVIDER_ERROR'],
    ['403 userRateLimitExceeded', gaxios(403, 'userRateLimitExceeded'), 'PROVIDER_ERROR'],
    ['403 otro', gaxios(403, 'forbidden'), 'PROVIDER_REJECTED'],
    ['400', gaxios(400), 'PROVIDER_REJECTED'],
    ['404', gaxios(404), 'PROVIDER_REJECTED'],
    ['ETIMEDOUT', Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), 'OUTCOME_UNKNOWN'],
    ['ECONNRESET', Object.assign(new Error('x'), { code: 'ECONNRESET' }), 'OUTCOME_UNKNOWN'],
    ['socket hang up', new Error('socket hang up'), 'OUTCOME_UNKNOWN'],
    ['500', gaxios(500), 'OUTCOME_UNKNOWN'],
    ['503', gaxios(503), 'OUTCOME_UNKNOWN'],
    ['abortado', Object.assign(new Error('aborted'), { name: 'AbortError' }), 'OUTCOME_UNKNOWN'],
    ['sin pistas', new Error('quota'), 'OUTCOME_UNKNOWN'],
  ])('clasifica el error %s como %s', async (_n, err, code) => {
    const { sender } = setup({ sendImpl: async () => { throw err; } });
    await expect(sender.send(input)).rejects.toMatchObject({ code });
  });

  it('envía el Message-ID propio, y pasa señal y timeout reales al cliente', async () => {
    const { sender, messagesSend } = setup();
    const ac = new AbortController();
    await sender.send({ ...input, messageId: 'id-1@findwork.local', signal: ac.signal, timeoutMs: 1234 });
    const [params, opts] = messagesSend.mock.calls[0] as unknown as [{ requestBody: { raw: string } }, { signal: AbortSignal; timeout: number }];
    expect(Buffer.from(params.requestBody.raw, 'base64url').toString('utf8')).toContain('Message-ID: <id-1@findwork.local>');
    expect(opts.signal).toBe(ac.signal);
    expect(opts.timeout).toBe(1234);
  });

  it('findSent busca en Enviados por rfc822msgid con el cliente actual (scope gmail.readonly)', async () => {
    const list = vi.fn(async () => ({ data: { messages: [{ id: 'gm-9', threadId: 'th-9' }] } }));
    const auth = { getAuthorizedGmail: vi.fn(async () => ({ gmail: { users: { messages: { list } } }, email: 'me@gmail.com', accountId: 'a' })) };
    const sender = new GmailMailSender({} as never, auth as never);
    await expect(sender.findSent('id-1@findwork.local')).resolves.toEqual({ providerMessageId: 'gm-9', threadId: 'th-9' });
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ userId: 'me', q: 'rfc822msgid:id-1@findwork.local' }));
    list.mockResolvedValueOnce({ data: {} } as never);
    await expect(sender.findSent('otro@x')).resolves.toBeNull();
  });

  it('rejects non-email channels and attachments without calling Gmail', async () => {
    const phone = setup({ channel: { type: 'PHONE', value: '+34600' } });
    await expect(phone.sender.send(input)).rejects.toBeInstanceOf(
      MailSendError,
    );
    expect(phone.messagesSend).not.toHaveBeenCalled();

    const att = setup();
    await expect(
      att.sender.send({ ...input, attachments: ['cv.pdf'] }),
    ).rejects.toMatchObject({
      code: 'ATTACHMENTS_UNSUPPORTED',
    });
    expect(att.messagesSend).not.toHaveBeenCalled();
  });
});

describe('GmailMailSender multipart opcional', () => {
  const decode = (messagesSend: { mock: { calls: unknown[][] } }) =>
    Buffer.from(
      (messagesSend.mock.calls[0][0] as { requestBody: { raw: string } }).requestBody.raw,
      'base64url',
    ).toString('utf8');

  it('sin html ni adjuntos sigue enviando text/plain', async () => {
    const { sender, messagesSend } = setup();
    await sender.send(input);
    const mime = decode(messagesSend);
    expect(mime).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(mime).not.toContain('multipart');
  });

  it('propaga html y mimeAttachments a multipart/mixed', async () => {
    const { sender, messagesSend } = setup();
    await sender.send({
      ...input,
      html: '<p>Hola</p>',
      mimeAttachments: [
        { filename: 'CV.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') },
      ],
    });
    const mime = decode(messagesSend);
    expect(mime).toContain('multipart/mixed');
    expect(mime).toContain('multipart/alternative');
    expect(mime).toContain('Content-Type: text/html; charset="UTF-8"');
    expect(mime).toContain('filename="CV.pdf"');
  });
});
