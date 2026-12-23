import { spawnSync } from 'node:child_process';
import { createServer as httpServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from './api-client.js';

const TOKEN = 'cabecera.cuerpo-secreto.firma_1';
const client = (fetchFn?: typeof fetch, baseUrl = 'http://api.test') => new ApiClient({ baseUrl, clientKey: 'clave-plugin', agentToken: TOKEN, fetchFn });
const messageOf = (p: Promise<unknown>) => p.then(() => 'sin error', (e: unknown) => inspect(e, { depth: 5 }));

const open: { close: () => void }[] = [];
afterEach(() => open.splice(0).forEach((s) => s.close()));
async function listen(status: number, headers: Record<string, string> = {}) {
  const seen: IncomingHttpHeaders[] = [];
  const server = httpServer((req, res) => {
    seen.push(req.headers);
    res.writeHead(status, headers).end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  open.push(server);
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe('identidad de la persona (CHISMOSO_AGENT_TOKEN)', () => {
  it('get, post, patch y put envían Authorization: Bearer además de la clave de cliente', async () => {
    const seen: (string | null)[][] = [];
    const api = client(async (_url, init) => {
      const h = new Headers(init?.headers);
      seen.push([init?.method ?? 'GET', h.get('authorization'), h.get('x-client-key')]);
      return Response.json({});
    });
    await api.get('/x');
    await api.post('/x', {});
    await api.patch('/x', {});
    await api.put('/x', {});
    expect(seen).toEqual(['GET', 'POST', 'PATCH', 'PUT'].map((m) => [m, `Bearer ${TOKEN}`, 'clave-plugin']));
  });

  it.each([undefined, '', '   ', '${CHISMOSO_AGENT_TOKEN}', 'con espacio', 'con\nsalto'])('no se crea con un token ausente o mal formado (%j), y no lo enseña', (agentToken) => {
    const make = () => new ApiClient({ baseUrl: 'http://api.test', clientKey: 'k', agentToken: agentToken as string });
    expect(make).toThrow(/CHISMOSO_AGENT_TOKEN/);
    if (agentToken?.trim() && !agentToken.startsWith('$')) expect(make).not.toThrow(agentToken);
  });

  it('no sigue redirecciones: el destino no recibe nada', async () => {
    const other = await listen(200);
    const api = await listen(307, { location: `${other.url}/robo` });
    for (const call of [client(undefined, api.url).get('/x'), client(undefined, api.url).post('/x', { a: 1 })]) {
      const message = await messageOf(call);
      expect(message).toMatch(/redirecci[oó]n/);
      expect(message).not.toContain(other.url);
    }
    expect(api.seen).toHaveLength(2);
    expect(api.seen[0].authorization).toBe(`Bearer ${TOKEN}`);
    expect(other.seen).toEqual([]);
  });

  it.each(['http://otro.test/x', '//otro.test/x', '/\\otro.test/x', 'https://api.test/x'])('no llama a otra dirección (%s)', async (path) => {
    let called = false;
    const api = client(async () => ((called = true), Response.json({})));
    await expect(api.get(path)).rejects.toThrow(/fuera de la API/);
    expect(called).toBe(false);
  });

  it('el token no sale en errores, respuestas ni al inspeccionar el cliente', async () => {
    const echo = client(async () => Response.json({ message: `Bearer ${TOKEN}` }, { status: 500 }));
    expect(await messageOf(echo.get('/x'))).not.toContain(TOKEN);
    const network = client(async () => {
      throw new TypeError(`fetch failed con Bearer ${TOKEN}`, { cause: Object.assign(new Error(TOKEN), { code: 'ECONNREFUSED' }) });
    });
    const message = await messageOf(network.get('/x'));
    expect(message).toContain('ECONNREFUSED');
    expect(message).not.toContain(TOKEN);
    const okEcho = client(async () => Response.json({ eco: TOKEN }));
    expect(await okEcho.get('/x')).toEqual({ eco: '[oculto]' });
    const broken = client(async () => new Response(TOKEN));
    expect(await messageOf(broken.get('/x'))).not.toContain(TOKEN);
    expect(inspect(okEcho, { depth: 5, showHidden: true }) + JSON.stringify(okEcho)).not.toContain(TOKEN);
  });
});

describe('arranque (main.ts)', () => {
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./main.ts', import.meta.url))], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { PATH: process.env.PATH, PLUGIN_CLIENT_KEY: 'clave-plugin-secreta', ...env },
      input: '',
      encoding: 'utf8',
      timeout: 20_000,
    });

  it('sin token no arranca y dice por qué, sin valores', () => {
    const r = run({});
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/no arranca.*CHISMOSO_AGENT_TOKEN/);
    expect(r.stdout).toBe('');
    const bad = run({ CHISMOSO_AGENT_TOKEN: 'valor secreto' });
    expect(bad.status).toBe(1);
    expect(r.stderr + bad.stderr).not.toMatch(/valor secreto|clave-plugin-secreta/);
  });

  it('con token arranca y no lo escribe', () => {
    const r = run({ CHISMOSO_AGENT_TOKEN: TOKEN });
    expect(r.status).toBe(0);
    expect(r.stdout + r.stderr).not.toContain(TOKEN);
  });
});
