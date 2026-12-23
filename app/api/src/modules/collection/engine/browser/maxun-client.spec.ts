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
  source: unknown;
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
const STATUS = 'GET /api/sdk/status';
const POLL = 'GET /api/sdk/robots/r-1/runs/run-1';
const ABORT = 'POST /api/sdk/robots/r-1/runs/run-1/abort';
const run = (data: unknown, status = 'success') =>
  json(200, { data: { runId: 'x', status, data } });

const running = json(202, { data: { runId: 'run-1', status: 'running' } });

/** Maxun simulado: servidor HTTP real en este equipo. */
async function maxun(overrides: Record<string, Handler> = {}) {
  const routes: Record<string, Handler> = {
    [CREATE]: json(201, { data: { recording_meta: { id: 'r-1' } } }),
    [EXECUTE]: run({ html: '<p>Dibujada</p>' }),
    [DELETE]: json(200, {}),
    [STATUS]: json(200, {}),
    ...overrides,
  };
  const calls: Call[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const route = `${req.method} ${req.url}`;
      calls.push({
        route,
        key: req.headers['x-api-key'],
        source: req.headers['x-run-source'],
        body,
      });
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
    expect(JSON.parse(server.calls[1].body)).toEqual({ wait: true });
    expect(server.calls[1].source).toBe('cli');
  });

  describe('si la ejecución sigue en marcha (202)', () => {
    it('consulta hasta que termina', async () => {
      let polls = 0;
      const server = await maxun({
        [EXECUTE]: running,
        [POLL]: (req, res) =>
          (++polls < 3 ? running : run({ html: '<p>Lista</p>' }))(req, res),
      });
      const client = createMaxunClient({ env: server.env, pollMs: 40 });
      const startedAt = Date.now();
      expect((await client.renderPage(PAGE)).html).toBe('<p>Lista</p>');
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(110);
      expect(server.routes()).toEqual([
        CREATE,
        EXECUTE,
        POLL,
        POLL,
        POLL,
        DELETE,
      ]);
    });

    it('si termina mal, error de página y nada que abortar', async () => {
      const server = await maxun({
        [EXECUTE]: running,
        [POLL]: run({}, 'failed'),
      });
      const client = createMaxunClient({ env: server.env, pollMs: 1 });
      const err = await failure(client.renderPage(PAGE));
      expect(err).toBeInstanceOf(BrowserPageError);
      expect(err.message).toMatch(/no terminó/);
      expect(server.routes().slice(2)).toEqual([POLL, DELETE]);
    });

    it.each([
      ['aborta', json(200, {})],
      ['abortar falla', json(500, {})],
    ])('al agotar el tiempo (%s): error original', async (_n, abort) => {
      const server = await maxun({
        [EXECUTE]: running,
        [POLL]: running,
        [ABORT]: abort,
      });
      const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
      const client = createMaxunClient({
        env: server.env,
        timeoutMs: 150,
        pollMs: 20,
      });
      const err = await failure(client.renderPage(PAGE));
      warn.mockRestore();
      expect(err).toBeInstanceOf(BrowserPageError);
      expect(err.message).toMatch(/tardó demasiado/);
      expect(server.routes().slice(-2)).toEqual([ABORT, DELETE]);
    });

    it('al cancelar durante la espera: aborta y borra, sin consultar más', async () => {
      const cancel = new AbortController();
      const server = await maxun({
        [EXECUTE]: (req, res) => {
          running(req, res);
          setTimeout(() => cancel.abort(), 50);
        },
        [ABORT]: json(200, {}),
      });
      const client = createMaxunClient({ env: server.env, pollMs: 60_000 });
      const err = await failure(client.renderPage(PAGE, cancel.signal));
      expect(err.message).toMatch(/cancelada/);
      expect(server.routes().slice(2)).toEqual([ABORT, DELETE]);
    });

    it('un identificador de ejecución que altera la ruta no se usa', async () => {
      const server = await maxun({
        [EXECUTE]: json(202, { data: { runId: '../x', status: 'running' } }),
      });
      const client = createMaxunClient({ env: server.env, pollMs: 1 });
      const err = await failure(client.renderPage(PAGE));
      expect(err.message).toMatch(/no tiene la forma/);
      expect(server.routes()).toEqual([CREATE, EXECUTE, DELETE]);
    });

    it('si la ejecución ya no existe (404), error de servicio', async () => {
      const server = await maxun({
        [EXECUTE]: running,
        [ABORT]: json(200, {}),
      });
      const client = createMaxunClient({ env: server.env, pollMs: 1 });
      expect(await failure(client.renderPage(PAGE))).toBeInstanceOf(
        BrowserUnavailableError,
      );
    });
  });

  it.each([
    ['en la raíz', { existing: true, data: { recording_meta: { id: 'r-1' } } }],
    ['en data', { data: { existing: true, recording_meta: { id: 'r-1' } } }],
  ])('un robot que ya existía (%s) ni se usa ni se borra', async (_n, body) => {
    const server = await maxun({ [CREATE]: json(200, body) });
    const err = await failure(
      createMaxunClient({ env: server.env }).renderPage(PAGE),
    );
    expect(err).toBeInstanceOf(BrowserPageError);
    expect(err.message).toMatch(/ya existía/);
    expect(server.routes()).toEqual([CREATE]);
  });

  it('un 404 al crear es de servicio: la dirección o la versión no valen', async () => {
    const server = await maxun({ [CREATE]: json(404, {}) });
    expect(
      await failure(createMaxunClient({ env: server.env }).renderPage(PAGE)),
    ).toBeInstanceOf(BrowserUnavailableError);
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
    const server = await maxun({ [CREATE]: denied, [STATUS]: denied });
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
    ['HTML vacío', run({ html: '  ' }), /vacía/],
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

  it.each([
    ['sin HTML', run({ markdown: 'a' }), /no tiene la forma/],
    ['no es JSON', (_q, res) => void res.end('<html>'), /no tiene la forma/],
    ['error 500', json(500, { error: 'x', message: 'detalle interno' }), /500/],
    ['error 429', json(429, {}), /429/],
  ] as [string, Handler, RegExp][])(
    'I3 · ejecutar con %s: error de servicio y robot borrado',
    async (_n, handler, message) => {
      const server = await maxun({ [EXECUTE]: handler });
      const err = await failure(
        createMaxunClient({ env: server.env }).renderPage(PAGE),
      );
      expect(err).toBeInstanceOf(BrowserUnavailableError);
      expect(err.message).toMatch(message);
      expect(err.message).not.toContain('detalle interno');
      expect(server.routes()).toEqual([CREATE, EXECUTE, DELETE]);
    },
  );

  describe('I4 · robots huérfanos', () => {
    it('cancelar durante la creación: espera el identificador y lo borra', async () => {
      const cancel = new AbortController();
      const server = await maxun({
        [CREATE]: (req, res) => {
          cancel.abort();
          setTimeout(() => {
            json(201, { data: { recording_meta: { id: 'r-1' } } })(req, res);
          }, 60);
        },
      });
      const err = await failure(
        createMaxunClient({ env: server.env }).renderPage(PAGE, cancel.signal),
      );
      expect(err.message).toMatch(/cancelada/);
      expect(server.routes()).toEqual([CREATE, DELETE]);
    });

    it('ya cancelada: no crea nada', async () => {
      const server = await maxun();
      const client = createMaxunClient({ env: server.env });
      const err = await failure(client.renderPage(PAGE, AbortSignal.abort()));
      expect(err.message).toMatch(/cancelada/);
      expect(server.calls).toEqual([]);
    });

    it('la creación tiene su propio tope', async () => {
      const server = await maxun({ [CREATE]: () => {} });
      const client = createMaxunClient({
        env: server.env,
        createTimeoutMs: 80,
      });
      const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
      const err = await failure(client.renderPage(PAGE));
      expect(String(warn.mock.calls[0])).toContain('chismoso-');
      warn.mockRestore();
      expect(err).toBeInstanceOf(BrowserUnavailableError);
      expect(err.message).toMatch(/tardó demasiado/);
    });

    it('sin identificador donde se espera: para y avisa con el nombre del robot', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
      const server = await maxun({
        [CREATE]: json(201, { data: { id: 'r-1' } }),
      });
      const err = await failure(
        createMaxunClient({ env: server.env }).renderPage(PAGE),
      );
      const { name } = JSON.parse(server.calls[0].body).meta;
      const message = String(warn.mock.calls[0]);
      warn.mockRestore();
      expect(err).toBeInstanceOf(BrowserUnavailableError);
      expect(message).toContain(name);
      expect(server.routes()).toEqual([CREATE]);
    });
  });

  describe('N4 · aviso con el nombre si pudo quedar un robot', () => {
    const attempt = async (create: Handler) => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
      const server = await maxun({ [CREATE]: create });
      const err = await failure(
        createMaxunClient({ env: server.env }).renderPage(PAGE),
      );
      const warnings = warn.mock.calls.map(String);
      warn.mockRestore();
      expect(err).toBeInstanceOf(BrowserUnavailableError);
      return {
        warnings,
        name: JSON.parse(server.calls[0].body).meta.name as string,
      };
    };
    const other = (extra: object) =>
      json(201, {
        data: { recording_meta: { id: 'r-1', ...extra } },
        message: 'detalle interno',
      });

    it.each([
      ['conexión cortada', (_req, res) => void res.destroy()],
      ['500', json(500, { error: `detalle interno ${KEY}` })],
      ['504', json(504, { error: `detalle interno ${KEY}` })],
      ['201 con otro nombre', other({ name: 'robot de otra persona' })],
      ['201 con otra URL', other({ url: 'https://otra.example/' })],
    ] as [string, Handler][])('%s: avisa una vez', async (_name, create) => {
      const { warnings, name } = await attempt(create);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(name);
      expect(warnings[0]).not.toMatch(
        new RegExp(`${KEY}|detalle interno|otra persona|otra\\.example`),
      );
    });

    it.each([400, 401, 409])('un rechazo claro (%i): no avisa', async (s) => {
      expect((await attempt(json(s, {}))).warnings).toEqual([]);
    });
  });

  describe('N5 · robots que ya existían', () => {
    const existing = json(200, {
      existing: true,
      data: { recording_meta: { id: 'r-1' } },
    });
    const created = json(201, { data: { recording_meta: { id: 'r-1' } } });
    const outcomes = async (creates: Handler[], execute?: Handler) => {
      const server = await maxun({
        [CREATE]: (req, res) => creates.shift()!(req, res),
        ...(execute && { [EXECUTE]: execute }),
      });
      const client = createMaxunClient({ env: server.env });
      const names: string[] = [];
      while (creates.length > 0)
        names.push(
          await client.renderPage(PAGE).then(
            () => 'leída',
            (err: Error) => err.name,
          ),
        );
      return names;
    };
    const page = 'BrowserPageError';

    it('tres sin leer ninguna página entre medias: el problema es de Maxun', async () => {
      expect(await outcomes([existing, existing, existing])).toEqual([
        page,
        page,
        'BrowserUnavailableError',
      ]);
      expect(
        await outcomes(
          [existing, created, existing, created, existing],
          run({}, 'failed'),
        ),
      ).toEqual([page, page, page, page, 'BrowserUnavailableError']);
    });

    it('sueltos entre páginas leídas: solo se pierden esas páginas', async () => {
      expect(
        await outcomes([existing, existing, created, existing, existing]),
      ).toEqual([page, page, 'leída', page, page]);
    });
  });

  describe('I6 · solo se usa y se borra el robot recién creado', () => {
    const meta = (extra: object) => ({
      data: { recording_meta: { id: 'r-1', ...extra } },
    });
    it.each([
      ['200 sin existing', 200, meta({ url: 'https://otra.example/' })],
      ['200 sin más datos', 200, meta({})],
      ['201 con otra URL', 201, meta({ url: 'https://otra.example/' })],
      ['201 con otro nombre', 201, meta({ name: 'robot de otra persona' })],
    ])('%s: ni se ejecuta ni se borra', async (_n, status, body) => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
      const server = await maxun({ [CREATE]: json(status, body) });
      const err = await failure(
        createMaxunClient({ env: server.env }).renderPage(PAGE),
      );
      warn.mockRestore();
      expect(err).toBeInstanceOf(BrowserUnavailableError);
      expect(server.routes()).toEqual([CREATE]);
    });

    it('201 con el nombre y la URL pedidos: se usa', async () => {
      const server = await maxun({
        [CREATE]: (req, res) => {
          const { name, url } = JSON.parse(server.calls.at(-1)!.body).meta;
          json(201, meta({ name, url }))(req, res);
        },
      });
      const client = createMaxunClient({ env: server.env });
      expect((await client.renderPage(PAGE)).html).toBe('<p>Dibujada</p>');
    });
  });

  it('un identificador de robot que altera la ruta no se usa', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const server = await maxun({
      [CREATE]: json(201, { data: { recording_meta: { id: '../../otro' } } }),
    });
    const err = await failure(
      createMaxunClient({ env: server.env }).renderPage(PAGE),
    );
    warn.mockRestore();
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
    expect(server.routes()).toEqual([STATUS]);
  });

  it('browserStatus: si no contesta a tiempo, caído', async () => {
    const server = await maxun({ [STATUS]: () => {} });
    expect(await browserStatus({ env: server.env, timeoutMs: 100 })).toBe(
      'CAIDO',
    );
  });
});
