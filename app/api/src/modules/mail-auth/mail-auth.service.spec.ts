import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { AuditService } from '../../core/audit/audit.service.js';
import type { PrismaService } from '../../core/prisma/prisma.service.js';
import { Logger } from '@nestjs/common';
import { decryptToken, encryptToken } from './token-crypto.js';

// Frontera Gmail/OAuth mockeada: getToken y users.getProfile.
const getToken = vi.fn();
const getProfile = vi.fn();
let tokensHandler: ((t: Record<string, unknown>) => void) | undefined;
vi.mock('googleapis', () => {
  class OAuth2 {
    generateAuthUrl(opts: { state: string }) {
      return `https://accounts.google.com/o/oauth2/v2/auth?state=${opts.state}`;
    }
    getToken = getToken;
    setCredentials() {}
    on(_event: string, fn: (t: Record<string, unknown>) => void) {
      tokensHandler = fn;
    }
  }
  return {
    google: { auth: { OAuth2 }, gmail: () => ({ users: { getProfile } }) },
  };
});

const { MailAuthService, isInvalidGrant } =
  await import('./mail-auth.service.js');

const key = randomBytes(32);
function setup() {
  const env: Record<string, string> = {
    GOOGLE_CLIENT_ID: 'id',
    GOOGLE_CLIENT_SECRET: 'secret',
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:4000/mail/oauth/callback',
    MAIL_TOKEN_ENC_KEY: key.toString('base64'),
  };
  const update = vi.fn(async () => ({}));
  const findFirst = vi.fn(async () => ({
    id: 'acc-1',
    email: 'me@gmail.com',
    status: 'CONNECTED',
    encryptedRefreshToken: encryptToken('rt-old', key),
    encryptedAccessToken: null,
    accessTokenExpiresAt: null,
  }));
  const upsert = vi.fn(async (args: { create: Record<string, unknown> }) => ({
    id: 'acc-1',
    ...args.create,
  }));
  const prisma = {
    mailAccount: { upsert, update, findFirst },
  } as unknown as PrismaService;
  const config = { get: (k: string) => env[k] } as unknown as ConfigService;
  const record = vi.fn();
  const audit = { record } as unknown as AuditService;
  return {
    service: new MailAuthService(prisma, config, audit),
    upsert,
    record,
    update,
  };
}

describe('MailAuthService.handleCallback', () => {
  it('stores refresh and access tokens encrypted, never in clear', async () => {
    const { service, upsert } = setup();
    getToken.mockResolvedValue({
      tokens: {
        refresh_token: 'rt-secret',
        access_token: 'at-secret',
        expiry_date: 1_900_000_000_000,
      },
    });
    getProfile.mockResolvedValue({
      data: { emailAddress: 'me@gmail.com', historyId: '42' },
    });
    const state = new URL(service.buildConsentUrl()).searchParams.get(
      'state',
    ) as string;

    await expect(service.handleCallback('code', state)).resolves.toEqual({
      connected: true,
      email: 'me@gmail.com',
    });
    const create = upsert.mock.calls[0][0].create as Record<string, string>;
    expect(JSON.stringify(create)).not.toContain('rt-secret');
    expect(decryptToken(create.encryptedRefreshToken, key)).toBe('rt-secret');
    expect(decryptToken(create.encryptedAccessToken, key)).toBe('at-secret');
    expect(create.historyId).toBe('42');
  });

  it('accepts each state only once', async () => {
    const { service } = setup();
    getToken.mockResolvedValue({ tokens: { refresh_token: 'rt' } });
    getProfile.mockResolvedValue({ data: { emailAddress: 'me@gmail.com' } });
    const state = new URL(service.buildConsentUrl()).searchParams.get(
      'state',
    ) as string;
    await service.handleCallback('code', state);
    await expect(service.handleCallback('code', state)).rejects.toThrow(
      /state/,
    );
  });

  it('answers 400 and audits connect_failed when Google rejects the code', async () => {
    const { service, record, upsert } = setup();
    getToken.mockRejectedValue(
      Object.assign(new Error('invalid_grant'), {
        response: { data: { error: 'invalid_grant' } },
      }),
    );
    const state = new URL(service.buildConsentUrl()).searchParams.get(
      'state',
    ) as string;
    await expect(service.handleCallback('bad', state)).rejects.toMatchObject({
      status: 400,
    });
    expect(upsert).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'mail_account.connect_failed' }),
    );
  });

  it('answers 502 and audits connect_failed when Gmail profile fails', async () => {
    const { service, record } = setup();
    getToken.mockResolvedValue({ tokens: { refresh_token: 'rt' } });
    getProfile.mockRejectedValue(new Error('socket hang up'));
    const state = new URL(service.buildConsentUrl()).searchParams.get(
      'state',
    ) as string;
    await expect(service.handleCallback('code', state)).rejects.toMatchObject({
      status: 502,
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'mail_account.connect_failed' }),
    );
  });

  it('detects invalid_grant from Google errors', () => {
    expect(
      isInvalidGrant({ response: { data: { error: 'invalid_grant' } } }),
    ).toBe(true);
    expect(isInvalidGrant(new Error('invalid_grant'))).toBe(true);
    expect(isInvalidGrant(new Error('quota exceeded'))).toBe(false);
  });
});

describe('MailAuthService token listener', () => {
  it('persists a rotated refresh token encrypted', async () => {
    const { service, update } = setup();
    await service.getAuthorizedGmail();
    tokensHandler?.({
      access_token: 'at-new',
      refresh_token: 'rt-new',
      expiry_date: 1,
    });
    const data = (
      update.mock.calls[0] as unknown as [{ data: Record<string, string> }]
    )[0].data;
    expect(decryptToken(data.encryptedRefreshToken, key)).toBe('rt-new');
    expect(decryptToken(data.encryptedAccessToken, key)).toBe('at-new');
  });

  it('logs (without the token) when persisting fails', async () => {
    const { service, update } = setup();
    update.mockRejectedValueOnce(new Error('db down'));
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    await service.getAuthorizedGmail();
    tokensHandler?.({ access_token: 'at-secret-value' });
    await new Promise((r) => setTimeout(r, 0));
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain('db down');
    expect(String(log.mock.calls[0][0])).not.toContain('at-secret-value');
  });
});
