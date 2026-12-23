import { randomBytes } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, type gmail_v1 } from 'googleapis';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { MailSendError } from '../communications/mail-sender.js';
import {
  decryptToken,
  encryptToken,
  parseEncryptionKey,
} from './token-crypto.js';

// DEC-015/DEC-048: solo el backend habla con Gmail. Scopes mínimos: enviar y
// leer (la lectura la usa la bandeja en slices posteriores).
export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
];

const STATE_TTL_MS = 10 * 60 * 1000;

type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

export function isInvalidGrant(err: unknown): boolean {
  const e = err as
    { message?: string; response?: { data?: { error?: string } } } | undefined;
  return (
    e?.response?.data?.error === 'invalid_grant' ||
    /invalid_grant/.test(e?.message ?? '')
  );
}

export interface AuthorizedGmail {
  gmail: gmail_v1.Gmail;
  email: string;
  accountId: string;
}

@Injectable()
export class MailAuthService {
  private readonly logger = new Logger(MailAuthService.name);
  // state anti-CSRF de un solo uso; en memoria basta (una sola API local, DEC-010).
  private readonly pendingStates = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  isConfigured(): boolean {
    return Boolean(
      this.config.get<string>('GOOGLE_CLIENT_ID') &&
      this.config.get<string>('GOOGLE_CLIENT_SECRET') &&
      this.config.get<string>('GOOGLE_REDIRECT_URI') &&
      this.config.get<string>('MAIL_TOKEN_ENC_KEY'),
    );
  }

  private key(): Buffer {
    return parseEncryptionKey(this.config.get<string>('MAIL_TOKEN_ENC_KEY'));
  }

  private oauthClient(): OAuth2Client {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Gmail OAuth is not configured (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, MAIL_TOKEN_ENC_KEY)',
      );
    }
    return new google.auth.OAuth2(
      this.config.get<string>('GOOGLE_CLIENT_ID'),
      this.config.get<string>('GOOGLE_CLIENT_SECRET'),
      this.config.get<string>('GOOGLE_REDIRECT_URI'),
    );
  }

  buildConsentUrl(): string {
    const client = this.oauthClient();
    const now = Date.now();
    for (const [s, exp] of this.pendingStates)
      if (exp < now) this.pendingStates.delete(s);
    const state = randomBytes(24).toString('base64url');
    this.pendingStates.set(state, now + STATE_TTL_MS);
    return client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: GMAIL_SCOPES,
      state,
    });
  }

  private consumeState(state: string | undefined): void {
    const exp = state ? this.pendingStates.get(state) : undefined;
    if (state) this.pendingStates.delete(state);
    if (!exp || exp < Date.now())
      throw new BadRequestException('invalid or expired OAuth state');
  }

  async handleCallback(
    code: string | undefined,
    state: string | undefined,
    error?: string,
  ) {
    this.consumeState(state);
    if (error) throw new BadRequestException(`Google denied consent: ${error}`);
    if (!code) throw new BadRequestException('missing OAuth code');

    const client = this.oauthClient();
    let tokens;
    try {
      ({ tokens } = await client.getToken(code));
    } catch (err) {
      // invalid_grant/código caducado: culpa de la petición → 400; resto → 502.
      const reason = isInvalidGrant(err)
        ? 'invalid_grant'
        : 'token_exchange_failed';
      await this.auditConnectFailed(reason, err);
      if (reason === 'invalid_grant') {
        throw new BadRequestException(
          'Google rejected the authorization code (expired or reused); retry the connection',
        );
      }
      throw new BadGatewayException(
        'could not exchange the authorization code with Google',
      );
    }
    if (!tokens.refresh_token) {
      await this.auditConnectFailed('no_refresh_token');
      throw new BadRequestException(
        'Google returned no refresh token; retry the connection',
      );
    }
    client.setCredentials(tokens);
    let profile;
    try {
      profile = await google
        .gmail({ version: 'v1', auth: client })
        .users.getProfile({ userId: 'me' });
    } catch (err) {
      await this.auditConnectFailed('profile_failed', err);
      throw new BadGatewayException(
        'could not read the Gmail profile from Google',
      );
    }
    const email = profile.data.emailAddress;
    if (!email)
      throw new BadRequestException('could not read the Gmail account address');

    const key = this.key();
    const data = {
      encryptedRefreshToken: encryptToken(tokens.refresh_token, key),
      encryptedAccessToken: tokens.access_token
        ? encryptToken(tokens.access_token, key)
        : null,
      accessTokenExpiresAt: tokens.expiry_date
        ? new Date(tokens.expiry_date)
        : null,
      historyId: profile.data.historyId ?? null,
      status: 'CONNECTED' as const,
    };
    const account = await this.prisma.mailAccount.upsert({
      where: { email },
      create: { email, ...data },
      update: { ...data, connectedAt: new Date() },
    });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: 'web',
      action: 'mail_account.connected',
      entityType: 'MailAccount',
      entityId: account.id,
      after: { email, scopes: GMAIL_SCOPES },
    });
    return { connected: true, email };
  }

  private async auditConnectFailed(reason: string, err?: unknown) {
    await this.audit.record({
      actorType: 'PERSON',
      actorId: 'web',
      action: 'mail_account.connect_failed',
      entityType: 'MailAccount',
      entityId: 'pending',
      after: {
        reason,
        message: err instanceof Error ? err.message : undefined,
      },
    });
  }

  private async currentAccount() {
    return this.prisma.mailAccount.findFirst({
      orderBy: { connectedAt: 'desc' },
    });
  }

  async status() {
    const account = await this.currentAccount();
    if (!account) {
      return {
        connected: false,
        email: null,
        status: null,
        expired: false,
        configured: this.isConfigured(),
      };
    }
    return {
      connected: account.status === 'CONNECTED',
      email: account.email,
      status: account.status,
      expired: account.status === 'EXPIRED',
      configured: this.isConfigured(),
    };
  }

  async markExpired(accountId: string) {
    const account = await this.prisma.mailAccount.update({
      where: { id: accountId },
      data: {
        status: 'EXPIRED',
        encryptedAccessToken: null,
        accessTokenExpiresAt: null,
      },
    });
    await this.audit.record({
      actorType: 'SYSTEM',
      action: 'mail_account.expired',
      entityType: 'MailAccount',
      entityId: account.id,
      after: { reason: 'invalid_grant' },
    });
  }

  // Cliente Gmail autenticado con la cuenta conectada; los access tokens
  // renovados se persisten (cifrados). Error controlado si no hay cuenta usable.
  async getAuthorizedGmail(): Promise<AuthorizedGmail> {
    const account = await this.currentAccount();
    if (!account)
      throw new MailSendError('NO_ACCOUNT', 'no Gmail account connected');
    if (account.status === 'EXPIRED') {
      throw new MailSendError(
        'ACCOUNT_EXPIRED',
        `Gmail authorization for ${account.email} expired; reconnect it`,
      );
    }
    if (account.status === 'REVOKED') {
      throw new MailSendError(
        'ACCOUNT_REVOKED',
        `Gmail access for ${account.email} was revoked; reconnect it`,
      );
    }
    const key = this.key();
    const client = this.oauthClient();
    client.setCredentials({
      refresh_token: decryptToken(account.encryptedRefreshToken, key),
      access_token: account.encryptedAccessToken
        ? decryptToken(account.encryptedAccessToken, key)
        : undefined,
      expiry_date: account.accessTokenExpiresAt?.getTime(),
    });
    // Persiste tokens renovados (y el refresh token si Google lo rota). Nunca
    // se registra el valor del token en el log.
    client.on('tokens', (tokens) => {
      const data: Prisma.MailAccountUpdateInput = {};
      if (tokens.access_token) {
        data.encryptedAccessToken = encryptToken(tokens.access_token, key);
        data.accessTokenExpiresAt = tokens.expiry_date
          ? new Date(tokens.expiry_date)
          : null;
      }
      if (tokens.refresh_token) {
        data.encryptedRefreshToken = encryptToken(tokens.refresh_token, key);
      }
      if (Object.keys(data).length === 0) return;
      this.prisma.mailAccount
        .update({ where: { id: account.id }, data })
        .catch((err: unknown) => {
          this.logger.error(
            `could not persist refreshed Gmail tokens for account ${account.id}: ${(err as Error).message}`,
          );
        });
    });
    return {
      gmail: google.gmail({ version: 'v1', auth: client }),
      email: account.email,
      accountId: account.id,
    };
  }
}
