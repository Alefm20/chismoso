import { spawn } from 'node:child_process';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WEB_SEARCH_HOOK } from './web-search-gate.js';

// El script se ejecuta como lo hace Claude Code: otro proceso, con el entorno que recibe.
const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

async function api(listener: RequestListener) {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const json = (status: number, body: unknown): RequestListener => (_req, res) => void res.writeHead(status, { 'content-type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body));

const SECRETS = { CHISMOSO_AGENT_TOKEN: 'tok.en', PLUGIN_CLIENT_KEY: 'clave-plugin' };
function run(env: Record<string, string>) {
  return new Promise<{ code: number | null; out: string; err: string; ms: number }>((done) => {
    const start = Date.now();
    const child = spawn(process.execPath, [WEB_SEARCH_HOOK], { env });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    child.stdin.on('error', () => undefined);
    child.stdin.end(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'WebSearch', tool_input: { query: 'consulta privada' } }));
    child.on('close', (code) => done({ code, out, err, ms: Date.now() - start }));
  });
}

describe('script que pide permiso para buscar en Internet', () => {
  it('solo deja buscar si la API dice que sí; identifica a la persona y no manda la consulta', async () => {
    let seen: unknown;
    const url = await api((req, res) => {
      let body = '';
      req.on('data', (d: Buffer) => (body += d.toString()));
      req.on('end', () => {
        seen = { method: req.method, url: req.url, auth: req.headers.authorization, key: req.headers['x-client-key'], body };
        json(200, { allowed: true, used: 1, limit: 20 })(req, res);
      });
    });
    expect(await run({ ...SECRETS, CHISMOSO_API_URL: url })).toMatchObject({ code: 0, out: '', err: '' });
    expect(seen).toEqual({ method: 'POST', url: '/assistant/web-searches', auth: 'Bearer tok.en', key: 'clave-plugin', body: '' });
  });

  it('límite alcanzado: lo niega y explica en español qué contar y que siga', async () => {
    const r = await run({ ...SECRETS, CHISMOSO_API_URL: await api(json(200, { allowed: false, used: 20, limit: 20 })) });
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/20 búsquedas/);
    expect(r.err).toMatch(/Díselo a la persona/);
    expect(r.err).toMatch(/sigue con lo demás/);
  });

  it('límite 0: dice que están apagadas', async () => {
    const r = await run({ ...SECRETS, CHISMOSO_API_URL: await api(json(200, { allowed: false, used: 0, limit: 0 })) });
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/desactivadas/);
  });

  const failures: Record<string, RequestListener> = {
    '401': json(401, { message: 'no' }),
    '403': json(403, { allowed: true }),
    '404': json(404, {}),
    '500': json(500, { allowed: true, used: 1, limit: 20 }),
    'redirección a un sí': (req, res) => (req.url === '/si' ? json(200, { allowed: true, used: 1, limit: 20 })(req, res) : void res.writeHead(302, { location: '/si' }).end()),
    'cuerpo que no es JSON': json(200, '<html>ok</html>'),
    'cuerpo vacío': json(200, ''),
    'null': json(200, 'null'),
    'allowed que no es true': json(200, { allowed: 'true', used: 1, limit: 20 }),
    'sin allowed': json(200, { ok: true }),
    'negada sin decir el límite': json(200, { allowed: false }),
    'conexión cortada': (req) => void req.socket.destroy(),
    'respuesta a medias': (_req, res) => {
      res.writeHead(200, { 'content-length': '100' });
      res.write('{"allowed":true');
      setTimeout(() => res.destroy(), 50);
    },
  };
  it.each(Object.entries(failures))('si falla el control (%s), la búsqueda se niega y no se confunde con el límite', async (_name, listener) => {
    const r = await run({ ...SECRETS, CHISMOSO_API_URL: await api(listener) });
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/No se pudo comprobar/);
    expect(r.err).not.toMatch(/tok\.en|clave-plugin/);
  });

  it('API apagada, sin token, sin clave o sin dirección: se niega', async () => {
    const url = await api(json(200, { allowed: true, used: 1, limit: 20 }));
    const envs: Record<string, string>[] = [
      { ...SECRETS, CHISMOSO_API_URL: 'http://127.0.0.1:1' },
      { PLUGIN_CLIENT_KEY: 'x', CHISMOSO_API_URL: url },
      { CHISMOSO_AGENT_TOKEN: 'x', CHISMOSO_API_URL: url },
      { ...SECRETS },
      { ...SECRETS, CHISMOSO_API_URL: 'no es una url' },
    ];
    for (const r of await Promise.all(envs.map(run))) {
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/No se pudo comprobar/);
    }
  });

  it('si la API no contesta, se rinde antes de que venza el hook', async () => {
    const r = await run({ ...SECRETS, CHISMOSO_API_URL: await api(() => undefined) });
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/No se pudo comprobar/);
    expect(r.ms).toBeLessThan(15_000);
  });
});
