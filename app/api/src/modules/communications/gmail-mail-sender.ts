import { normalizeValue } from '../do-not-contact/do-not-contact.schemas.js';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import {
  isInvalidGrant,
  MailAuthService,
} from '../mail-auth/mail-auth.service.js';
import { buildMimeMessage } from './mime.js';
import {
  MailSendError,
  type MailSendErrorCode,
  type MailSendInput,
  type MailSendResult,
  type MailSender,
} from './mail-sender.js';

const SAFE_NETWORK_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);
const QUOTA_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded']);

// Qué pasó con el envío según el error: PROVIDER_ERROR (seguro que no salió:
// no llegó a conectar, 429, cuota), PROVIDER_REJECTED (4xx restantes) y
// OUTCOME_UNKNOWN para todo lo ambiguo (timeouts, resets, 5xx, sin pistas).
export function classifyGmailSendError(err: unknown): MailSendErrorCode {
  const e = err as {
    code?: string | number;
    status?: number;
    response?: { status?: number; data?: { error?: { errors?: { reason?: string }[] } } };
    errors?: { reason?: string }[];
  };
  const codeNum = typeof e.code === 'number' ? e.code : /^\d{3}$/.test(String(e.code)) ? Number(e.code) : undefined;
  const status = e.response?.status ?? e.status ?? codeNum;
  if (status === undefined) {
    return typeof e.code === 'string' && SAFE_NETWORK_CODES.has(e.code) ? 'PROVIDER_ERROR' : 'OUTCOME_UNKNOWN';
  }
  if (status === 429) return 'PROVIDER_ERROR';
  if (status === 403) {
    const reasons = [...(e.errors ?? []), ...(e.response?.data?.error?.errors ?? [])].map((x) => x.reason);
    return reasons.some((r) => r && QUOTA_REASONS.has(r)) ? 'PROVIDER_ERROR' : 'PROVIDER_REJECTED';
  }
  if (status >= 400 && status < 500) return 'PROVIDER_REJECTED';
  return 'OUTCOME_UNKNOWN';
}

// DEC-015: envío real vía Gmail API (users.messages.send) con la cuenta
// conectada por OAuth. La autorización (RULE-011) ya la verificó
// CommunicationsService antes de llegar aquí.
@Injectable()
export class GmailMailSender implements MailSender {
  readonly requiresAccount = true;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailAuth: MailAuthService,
  ) {}

  async send(input: MailSendInput): Promise<MailSendResult> {
    const channel = await this.prisma.contactChannel.findUnique({
      where: { id: input.recipientChannelId },
    });
    if (!channel || channel.type !== 'EMAIL') {
      throw new MailSendError(
        'INVALID_RECIPIENT',
        'recipient channel is not an email address',
      );
    }
    // El canal pudo cambiar entre la reserva (guardia) y este envío: solo sale a lo aprobado.
    if (normalizeValue(channel.value, 'EMAIL') !== input.recipientAddress) {
      throw new MailSendError('INVALID_RECIPIENT', 'the recipient address changed after the approval was checked');
    }
    if (input.attachments.length > 0) {
      throw new MailSendError(
        'ATTACHMENTS_UNSUPPORTED',
        'attachments are not supported by the Gmail sender yet',
      );
    }

    const { gmail, email, accountId } =
      await this.mailAuth.getAuthorizedGmail();
    const raw = Buffer.from(
      buildMimeMessage({
        from: email,
        to: input.recipientAddress,
        subject: input.subject,
        body: input.body,
        messageId: input.messageId,
        html: input.html,
        attachments: input.mimeAttachments,
      }),
      'utf8',
    ).toString('base64url');

    try {
      const res = await gmail.users.messages.send(
        { userId: 'me', requestBody: { raw } },
        { signal: input.signal, timeout: input.timeoutMs },
      );
      if (!res.data.id) throw new Error('Gmail returned no message id');
      return {
        providerMessageId: res.data.id,
        threadId: res.data.threadId ?? undefined,
      };
    } catch (err) {
      if (isInvalidGrant(err)) {
        await this.mailAuth.markExpired(accountId);
        throw new MailSendError(
          'ACCOUNT_EXPIRED',
          `Gmail authorization for ${email} expired; reconnect it`,
        );
      }
      throw new MailSendError(
        classifyGmailSendError(err),
        `Gmail send failed: ${(err as Error).message}`,
      );
    }
  }

  // Conciliación: ¿está en Enviados el correo con este Message-ID? Usa el mismo
  // cliente y los scopes ya concedidos (gmail.readonly permite messages.list con q).
  async findSent(messageId: string) {
    const { gmail } = await this.mailAuth.getAuthorizedGmail();
    const res = await gmail.users.messages.list({
      userId: 'me',
      q: `rfc822msgid:${messageId}`,
      maxResults: 1,
    });
    const hit = res.data.messages?.[0];
    if (!hit?.id) return null;
    return { providerMessageId: hit.id, threadId: hit.threadId ?? undefined };
  }
}
