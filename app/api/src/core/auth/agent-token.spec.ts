import { encode } from '@auth/core/jwt';
import { agentTokenSecret, readAgentToken, readSearchToken, signAgentToken, signSearchToken, type AgentClaims } from './agent-token.js';
import { decodeSession, SESSION_COOKIE } from './session-token.js';

const AUTH = 'clave-de-la-cookie-0123456789-0123456789';
const secret = agentTokenSecret({ AUTH_SECRET: AUTH });
const claims: AgentClaims = {
  userId: '22222222-2222-4222-8222-222222222222',
  tenantId: '11111111-1111-4111-8111-111111111111',
  sessionId: '33333333-3333-4333-8333-333333333333',
  scope: 'agent',
  runId: 'm1',
  roleId: 'r1',
  sv: 3,
};

describe('token del agente', () => {
  it('ida y vuelta: lleva persona, empresa, conversación, ámbito y ejecución', async () => {
    expect(await readAgentToken(await signAgentToken(claims, secret, 60_000), secret)).toEqual(claims);
  });

  it('tiene la forma de un token Bearer y su contenido no se lee sin la clave', async () => {
    const token = await signAgentToken(claims, secret, 60_000);
    expect(token).toMatch(/^[A-Za-z0-9._~+/-]+=*$/);
    const readable = token.split('.').map((p) => Buffer.from(p, 'base64url').toString('latin1')).join(' ');
    expect(readable).not.toContain(claims.userId);
  });

  it('caducado, aunque sea por un segundo, o alterado: no vale', async () => {
    expect(await readAgentToken(await signAgentToken(claims, secret, -1000), secret)).toBeNull();
    const token = await signAgentToken(claims, secret, 60_000);
    const parts = token.split('.');
    for (const i of [0, 2, 3, 4]) {
      const altered = parts.map((p, j) => (j === i ? (p.startsWith('A') ? 'B' : 'A') + p.slice(1) : p)).join('.');
      expect(await readAgentToken(altered, secret), `parte ${i}`).toBeNull();
    }
    for (const bad of ['', 'x', 'a.b.c', `${token}x`]) expect(await readAgentToken(bad, secret), bad).toBeNull();
  });

  it('firmado con la clave de la cookie, o una cookie de sesión: no vale; y el token no vale como cookie', async () => {
    expect(await readAgentToken(await signAgentToken(claims, AUTH, 60_000), secret)).toBeNull();
    const cookie = await encode({ token: { ...claims, v: 1 }, secret: AUTH, salt: SESSION_COOKIE });
    expect(await readAgentToken(cookie, secret)).toBeNull();
    expect(await readAgentToken(cookie, AUTH)).toBeNull();
    expect(await decodeSession(await signAgentToken(claims, secret, 60_000), AUTH, SESSION_COOKIE)).toBeNull();
    expect(await decodeSession(await signAgentToken(claims, AUTH, 60_000), AUTH, SESSION_COOKIE)).toBeNull();
  });

  it('el de solo contar búsquedas no vale como token completo, ni al revés', async () => {
    const only = await signSearchToken(claims, secret, 60_000);
    expect(await readSearchToken(only, secret)).toEqual(claims);
    expect(await readAgentToken(only, secret)).toBeNull();
    expect(await readSearchToken(await signAgentToken(claims, secret, 60_000), secret)).toBeNull();
    expect(await readSearchToken(await signSearchToken(claims, secret, -1000), secret)).toBeNull();
  });

  it('sin algún dato no vale', async () => {
    for (const key of Object.keys(claims)) {
      const rest: Record<string, unknown> = { ...claims };
      delete rest[key];
      expect(await readAgentToken(await signAgentToken(rest as AgentClaims, secret, 60_000), secret), key).toBeNull();
    }
  });

  it('la clave: propia si está, y si no derivada; nunca la de la cookie, ni corta', () => {
    const own = 'clave-propia-del-agente-0123456789-abcdef';
    expect(agentTokenSecret({ AUTH_SECRET: AUTH, AGENT_TOKEN_SECRET: own })).toBe(own);
    expect(secret).not.toBe(AUTH);
    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(() => agentTokenSecret({ AUTH_SECRET: AUTH, AGENT_TOKEN_SECRET: AUTH })).toThrow(/distinta/);
    expect(() => agentTokenSecret({ AUTH_SECRET: AUTH, AGENT_TOKEN_SECRET: 'corta' })).toThrow(/AGENT_TOKEN_SECRET/);
    expect(() => agentTokenSecret({})).toThrow(/AUTH_SECRET/);
  });
});
