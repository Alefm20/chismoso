// Lectura y descifrado de la cookie de sesión de Auth.js.
import { encode } from '@auth/core/jwt';
import { decodeSession, isSecureOrigin, readSessionCookie, requireAuthSecret, SESSION_COOKIE, SECURE_SESSION_COOKIE } from './session-token.js';

const SECRET = 'secreto-de-prueba-de-32-caracteres!!';

describe('session-token', () => {
  it('solo acepta la cookie que toca según WEB_ORIGIN: http -> normal, https -> __Secure-', () => {
    expect(readSessionCookie(`a=1; ${SESSION_COOKIE}=tok`, false)).toEqual({ name: SESSION_COOKIE, value: 'tok' });
    expect(readSessionCookie(`${SECURE_SESSION_COOKIE}=b`, false)).toBeNull();
    expect(readSessionCookie(`${SESSION_COOKIE}=a; ${SECURE_SESSION_COOKIE}=b`, true)).toEqual({ name: SECURE_SESSION_COOKIE, value: 'b' });
    expect(readSessionCookie(`${SESSION_COOKIE}=a`, true)).toBeNull();
    expect(readSessionCookie('otra=1', false)).toBeNull();
    expect(readSessionCookie(undefined, false)).toBeNull();
  });

  it('isSecureOrigin: https en WEB_ORIGIN', () => {
    expect(isSecureOrigin('https://app.example')).toBe(true);
    expect(isSecureOrigin('http://localhost:8080')).toBe(false);
    expect(isSecureOrigin(undefined)).toBe(false);
  });

  it('descifra un token de Auth.js con AUTH_SECRET y el nombre de la cookie como salt', async () => {
    const token = await encode({ token: { userId: 'u-1', v: 1, sv: 3 }, secret: SECRET, salt: SESSION_COOKIE });
    expect(await decodeSession(token, SECRET, SESSION_COOKIE)).toEqual({ userId: 'u-1', v: 1, sv: 3 });
    const noSv = await encode({ token: { userId: 'u-1', v: 1 }, secret: SECRET, salt: SESSION_COOKIE });
    expect(await decodeSession(noSv, SECRET, SESSION_COOKIE)).toBeNull();
  });

  it('REQ-005 criterio 7: token firmado con otro secreto, con otro salt, manipulado o caducado -> null', async () => {
    const other = await encode({ token: { userId: 'u-1', v: 1 }, secret: 'otro-secreto-distinto-de-32-caracteres', salt: SESSION_COOKIE });
    expect(await decodeSession(other, SECRET, SESSION_COOKIE)).toBeNull();
    const good = await encode({ token: { userId: 'u-1', v: 1 }, secret: SECRET, salt: SESSION_COOKIE });
    expect(await decodeSession(good, SECRET, SECURE_SESSION_COOKIE)).toBeNull();
    const tampered = good.slice(0, -4) + (good.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(await decodeSession(tampered, SECRET, SESSION_COOKIE)).toBeNull();
    expect(await decodeSession('basura', SECRET, SESSION_COOKIE)).toBeNull();
    const expired = await encode({ token: { userId: 'u-1', v: 1 }, secret: SECRET, salt: SESSION_COOKIE, maxAge: -60 });
    expect(await decodeSession(expired, SECRET, SESSION_COOKIE)).toBeNull();
  });

  it('sin userId o con otra versión del token -> null', async () => {
    const noUser = await encode({ token: { v: 1 }, secret: SECRET, salt: SESSION_COOKIE });
    expect(await decodeSession(noUser, SECRET, SESSION_COOKIE)).toBeNull();
    const oldVersion = await encode({ token: { userId: 'u-1', v: 0 }, secret: SECRET, salt: SESSION_COOKIE });
    expect(await decodeSession(oldVersion, SECRET, SESSION_COOKIE)).toBeNull();
  });

  it('sin AUTH_SECRET, o con uno corto, no se verifica ninguna sesión', () => {
    for (const bad of [undefined, '', 'corto']) expect(() => requireAuthSecret(bad)).toThrow(/AUTH_SECRET/);
    expect(requireAuthSecret(SECRET)).toBe(SECRET);
  });
});
