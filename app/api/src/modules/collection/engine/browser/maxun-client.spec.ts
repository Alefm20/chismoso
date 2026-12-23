import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserPageError,
  browserStatus,
  BrowserUnavailableError,
  createMaxunClient,
} from './maxun-client.js';

const KEY = 'clave-de-prueba-123';
const PAGE = 'https://tienda.example/moviles';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
interface Call {
  route: string;
  key: unknown;
  body: string;
}

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const json =
  (status: number, body: unknown): Handler =>
  (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

const CREATE = 'POST /api/sdk/robots';
const EXECUTE = 'POST /api/sdk/robots/r-1/execute';
const DELETE = 'DELETE /api/sdk/robots/r-1';
const LIST = 'GET /api/robots';
const run = (data: unknown, status = 'success') =>
  json(200, { data: { runId: 'x', status, data } });

/** Maxun simulado: servidor HTTP real en este equipo. */
async function maxun(overrides: Record<string, Handler> = {}) {
  const routes: Record<string, Handler> = {
    [CREATE]: json(201, { data: { recording_meta: { id: 'r-1' } } }),
    [EXECUTE]: run({ html: '<p>Dibujada</p>' }),
    [DELETE]: json(200, {}),
    [LIST]: json(200, {}),
    ...overrides,
  };
  const calls: Call[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const route = `${req.method} ${req.url}`;
      calls.push({ route, key: req.headers['x-api-key'], body });
      (routes[route] ?? json(404, {}))(req, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  closers.push(close);
  const { port } = server.address() as AddressInfo;
  const env = {
    MAXUN_API_URL: `http://127.0.0.1:${port}/`,
    MAXUN_API_KEY: KEY,
  };
  return { env, calls, close, routes: () => calls.map((c) => c.route) };
}

const failure = (work: Promise<unknown>) =>
  work.then(
    () => {
      throw new Error('se esperaba un fallo');
    },
    (err: Error) => err,
  );

describe('cliente de Maxun', () => {
  it('crea un robot temporal, lo ejecuta, devuelve el HTML dibujado y lo borra', async () => {
    const server = await maxun();
    const page = await createMaxunClient({ env: server.env }).renderPage(PAGE);
    expect(page).toEqual({ html: '<p>Dibujada</p>', finalUrl: null });
    expect(server.routes()).toEqual([CREATE, EXECUTE, DELETE]);
    expect(JSON.parse(server.calls[0].body)).toMatchObject({
      meta: { type: 'scrape', url: PAGE, formats: ['html'] },
      workflow: [],
    });
  });

  it('la clave viaja solo en la cabecera', async () => {
    const server = await maxun();
    await createMaxunClient({ env: server.env }).renderPage(PAGE);
    for (const call of server.calls) {
      expect(call.key).toBe(KEY);
      expect(call.route + call.body).not.toContain(KEY);
    }
  });

  it('admite el HTML como lista y la URL final si Maxun la da', async () => {
    const server = await maxun({
      [EXECUTE]: run({ html: [{ content: '<p>A</p>' }], url: `${PAGE}/2` }),
    });
    expect(
      await createMaxunClient({ env: server.env }).renderPage(PAGE),
    ).toEqual({ html: '<p>A</p>', finalUrl: `${PAGE}/2` });
  });

  it.each([
    ['sin nada', {}, /MAXUN_API_URL y MAXUN_API_KEY/],
    [
      'sin clave',
      { MAXUN_API_URL: 'http://127.0.0.1:1' },
      /falta MAXUN_API_KEY/,
    ],
    [
      'URL rara',
      { MAXUN_API_URL: 'ftp://x', MAXUN_API_KEY: KEY },
      /MAXUN_API_URL no es/,
    ],
    [
      'URL con contraseña',
      { MAXUN_API_URL: 'http://u:secreto@x', MAXUN_API_KEY: KEY },
      /MAXUN_API_URL no es/,
    ],
    [
      'clave partida',
      { MAXUN_API_URL: 'http://127.0.0.1:1', MAXUN_API_KEY: 'a\nb' },
      /MAXUN_API_KEY no es/,
    ],
  ])('sin configurar (%s): error claro', async (_name, env, message) => {
    const err = await failure(createMaxunClient({ env }).renderPage(PAGE));
    expect(err).toBeInstanceOf(BrowserUnavailableError);
    expect(err.message).toMatch(message);
    expect(err.message).not.toContain('secreto');
    expect(await browserStatus({ env })).toBe('SIN_CONFIGURAR');
  });

  it('lento: corta al llegar al tope y borra el robot', async () => {
    const server = await maxun({ [EXECUTE]: () => {} });
    const client = createMaxunClient({ env: server.env, timeoutMs: 150 });
    const err = await failure(client.renderPage(PAGE));
    expect(err).toBeInstanceOf(BrowserPageError);
    expect(err.message).toMatch(/tardó demasiado/);
    expect(server.routes()).toContain(DELETE);
  });

  it('cancelado: deja de esperar y borra el robot', async () => {
    const abort = new AbortController();
    const server = await maxun({ [EXECUTE]: () => abort.abort() });
    const client = createMaxunClient({ env: server.env });
    const err = await failure(client.renderPage(PAGE, abort.signal));
    expect(err.message).toMatch(/cancelada/);
    expect(server.routes()).toContain(DELETE);
  });

  it('caído: error de servicio, no de página', async () => {
    const server = await maxun();
    server.close();
    const err = await failure(
      createMaxunClient({ env: server.env }).renderPage(PAGE),
    );
    expect(err).toBeInstanceOf(BrowserUnavailableError);
    expect(await browserStatus({ env: server.env })).toBe('CAIDO');
  });

  it('clave rechazada: error de servicio sin la clave ni la respuesta', async () => {
    const denied = json(401, { error: `clave ${KEY} no válida` });
    const server = await maxun({ [CREATE]: denied, [LIST]: denied });
    const err = await failure(
      createMaxunClient({ env: server.env }).renderPage(PAGE),
    );
    expect(err).toBeInstanceOf(BrowserUnavailableError);
    expect(err.message).toMatch(/rechaza la clave/);
    expect(`${err.stack} ${JSON.stringify(err)}`).not.toContain(KEY);
    expect(err.cause).toBeUndefined();
    expect(await browserStatus({ env: server.env })).toBe('CAIDO');
  });

  it('no sigue redirecciones: la clave no sale de MAXUN_API_URL', async () => {
    const other = await maxun();
    const server = await maxun({
      [CREATE]: (_req, res) => {
        res.writeHead(307, { location: `${other.env.MAXUN_API_URL}robar` });
        res.end();
      },
    });
    const err = await failure(
      createMaxunClient({ env: server.env }).renderPage(PAGE),
    );
    expect(err.message).toMatch(/307/);
    expect(other.calls).toEqual([]);
  });

  it('una respuesta de más de 5 MB se corta', async () => {
    const server = await maxun({
      [EXECUTE]: run({ html: 'x'.repeat(5_000_001) }),
    });
    const err = await failure(
      createMaxunClient({ env: server.env }).renderPage(PAGE),
    );
    expect(err).toBeInstanceOf(BrowserPageError);
    expect(err.message).toMatch(/5 MB/);
  });

  it.each([
    ['ejecución fallida', run({ html: '<p>a</p>' }, 'failed'), /no terminó/],
    ['sin HTML', run({ markdown: 'a' }), /no tiene la forma/],
    ['HTML vacío', run({ html: '  ' }), /vacía/],
    ['no es JSON', (_q, res) => void res.end('<html>'), /no tiene la forma/],
    ['error 500', json(500, { error: 'detalle interno' }), /500/],
  ] as [string, Handler, RegExp][])(
    '%s: error de página',
    async (_n, handler, message) => {
      const server = await maxun({ [EXECUTE]: handler });
      const err = await failure(
        createMaxunClient({ env: server.env }).renderPage(PAGE),
      );
      expect(err).toBeInstanceOf(BrowserPageError);
      expect(err.message).toMatch(message);
      expect(err.message).not.toContain('detalle interno');
      expect(server.routes()).toContain(DELETE);
    },
  );

  it('un identificador de robot que altera la ruta no se usa', async () => {
    const server = await maxun({
      [CREATE]: json(201, { data: { recording_meta: { id: '../../otro' } } }),
    });
    const err = await failure(
      createMaxunClient({ env: server.env }).renderPage(PAGE),
    );
    expect(err.message).toMatch(/no tiene la forma/);
    expect(server.routes()).toEqual([CREATE]);
  });

  it('si no se puede borrar el robot, la página leída vale igual y se avisa', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const server = await maxun({ [DELETE]: json(500, {}) });
    const page = await createMaxunClient({ env: server.env }).renderPage(PAGE);
    expect(page.html).toBe('<p>Dibujada</p>');
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0])).toContain('r-1');
    expect(String(warn.mock.calls[0])).not.toContain(KEY);
    warn.mockRestore();
  });

  it('browserStatus: conectado', async () => {
    const server = await maxun();
    expect(await browserStatus({ env: server.env })).toBe('CONECTADO');
    expect(server.routes()).toEqual([LIST]);
  });

  it('browserStatus: si no contesta a tiempo, caído', async () => {
    const server = await maxun({ [LIST]: () => {} });
    expect(await browserStatus({ env: server.env, timeoutMs: 100 })).toBe(
      'CAIDO',
    );
  });
});
