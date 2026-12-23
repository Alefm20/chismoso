import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ClientKeyGuard } from './client-key.guard.js';

const guardWith = (env: Record<string, string>) => new ClientKeyGuard({ get: (k: string) => env[k] } as unknown as ConfigService);
const contextWith = (req: object) => ({ switchToHttp: () => ({ getRequest: () => req }) }) as unknown as ExecutionContext;
const reqWith = (key?: string) => ({ header: () => key }) as { header: () => string | undefined; client?: string };

describe('ClientKeyGuard', () => {
  const guard = guardWith({ WEB_CLIENT_KEY: 'clave-web', PLUGIN_CLIENT_KEY: 'clave-plugin' });

  it('identifica el origen por su clave', () => {
    for (const [key, client] of [['clave-web', 'web'], ['clave-plugin', 'plugin']]) {
      const req = reqWith(key);
      expect(guard.canActivate(contextWith(req))).toBe(true);
      expect(req.client).toBe(client);
    }
  });

  it('401 sin clave, con otra, o si no hay claves configuradas', () => {
    expect(() => guard.canActivate(contextWith(reqWith()))).toThrow();
    expect(() => guard.canActivate(contextWith(reqWith('otra')))).toThrow();
    const empty = guardWith({ WEB_CLIENT_KEY: '', PLUGIN_CLIENT_KEY: '' });
    for (const key of ['', 'undefined']) expect(() => empty.canActivate(contextWith(reqWith(key)))).toThrow();
  });

  it('no arranca si la web y el plugin comparten clave: el plugin pasaría por la web', () => {
    expect(() => guardWith({ WEB_CLIENT_KEY: 'x', PLUGIN_CLIENT_KEY: 'x' })).toThrow(/PLUGIN_CLIENT_KEY/);
  });
});
