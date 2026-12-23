import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetch as undiciFetch } from 'undici';
import { vi } from 'vitest';
import {
  createSafeReader,
  type SafeReaderDeps,
} from '../../src/modules/collection/reader/safe-reader.js';
import { recipeSchema } from '../../src/modules/collection/recipe/recipe.schema.js';
import type { RunDeps } from '../../src/modules/collection/recipe/recipe.types.js';

// Motor, lector seguro y lector con navegador de verdad, contra dos servidores
// HTTP locales: la tienda y un Maxun simulado.
export const SITE = 'http://tienda.example';
export const CHALLENGE =
  '<title>Just a moment...</title><div class="cf-chl-x">Espera</div>';
export const SHELL = '<title>Tienda</title><div id="app"></div>';
export const MAX_BYTES = 5_000_000;

export type Handler = (
  req: IncomingMessage,
  res: ServerResponse,
  body: string,
) => void;

export const html =
  (body: string, status = 200): Handler =>
  (_req, res) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  };
export const json =
  (status: number, body: unknown): Handler =>
  (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
export const redirect =
  (location: string): Handler =>
  (_req, res) => {
    res.writeHead(302, { location });
    res.end();
  };
export const card = (sku: string, price = '99 USD') =>
  `<div class="card" data-id="${sku}"><a href="/p/${sku}">Producto ${sku}</a><b>${price}</b></div>`;
export const listing = (...skus: string[]) =>
  `<title>Móviles</title>${skus.map((sku) => card(sku)).join('')}`;

const closers: (() => void)[] = [];
/** Para `beforeEach`: ningún test usa el Maxun del equipo. */
export function withoutMaxun() {
  vi.stubEnv('MAXUN_API_URL', '');
  vi.stubEnv('MAXUN_API_KEY', '');
}
/** Para `afterEach`. */
export function closeServers() {
  vi.unstubAllEnvs();
  for (const close of closers.splice(0)) close();
}

async function serve(routes: Record<string, Handler>, missing: Handler) {
  const calls: string[] = [];
  const server = createServer((req, res) => {
    const key = `${req.method} ${req.url}`;
    calls.push(key);
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => (routes[key] ?? missing)(req, res, body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  closers.push(close);
  const { port } = server.address() as AddressInfo;
  return { calls, port, close };
}

/**
 * La tienda está en 127.0.0.1, que el lector seguro rechaza al conectar: solo
 * se cambia ese destino. Redirecciones, cabeceras y topes son los suyos.
 */
export async function shop(routes: Record<string, Handler>) {
  const server = await serve(
    { 'GET /robots.txt': html('User-agent: *\nDisallow: /privado'), ...routes },
    html('no existe', 404),
  );
  const agents = new Set<unknown>();
  const fetchImpl: SafeReaderDeps['fetchImpl'] = (url, init) => {
    const { dispatcher: _omitted, ...rest } = init;
    agents.add((rest.headers as Record<string, string>)['User-Agent']);
    const local = url.replace(SITE, `http://127.0.0.1:${server.port}`);
    return undiciFetch(local, rest as never) as unknown as Promise<Response>;
  };
  const deps: RunDeps = {
    reader: createSafeReader({ fetchImpl, sleep: async () => {} }),
    sleep: async () => {},
  };
  const pages = () => server.calls.filter((c) => c !== 'GET /robots.txt');
  return { ...server, deps, pages, agents };
}

export const CREATE = 'POST /api/sdk/robots';
export const EXECUTE = 'POST /api/sdk/robots/r-1/execute';
export const DELETE = 'DELETE /api/sdk/robots/r-1';
export const STATUS = 'GET /api/sdk/status';
export const drawn = (body: string, extra = {}) =>
  json(200, { data: { status: 'success', data: { html: body, ...extra } } });

export async function maxun(routes: Record<string, Handler> = {}) {
  const server = await serve(
    {
      [STATUS]: json(200, {}),
      [CREATE]: json(201, { data: { recording_meta: { id: 'r-1' } } }),
      [EXECUTE]: drawn(listing('A', 'B')),
      [DELETE]: json(200, {}),
      ...routes,
    },
    json(404, {}),
  );
  vi.stubEnv('MAXUN_API_URL', `http://127.0.0.1:${server.port}`);
  vi.stubEnv('MAXUN_API_KEY', 'clave-de-prueba');
  return server;
}

export const css = (path: string, attr?: string) => ({
  from: 'css',
  path,
  attr,
});
export const recipe = (method: 'html' | 'browser', changes = {}) =>
  recipeSchema.parse({
    version: 1,
    method,
    entryUrls: [`${SITE}/`],
    categories: [
      { name: 'Móviles', url: `${SITE}/moviles`, categoryKey: 'moviles' },
    ],
    pagination: { type: 'none' },
    item: { path: '.card', link: css('a', 'href') },
    fields: {
      title: css('a'),
      price: css('b'),
      currency: css('b'),
      sku: css(':scope', 'data-id'),
    },
    validation: { minItems: 1 },
    limits: { delayMs: 1500, maxPages: 20, maxMinutes: 5 },
    ...changes,
  });
export const PAGE = 'GET /moviles';
export const skus = (items: { sku: string | null }[]) =>
  items.map((i) => i.sku);
export const codes = (errors: { code: string }[]) => errors.map((e) => e.code);

/**
 * Maxun que dibuja cada dirección a su manera (ruta y parámetros → HTML, y
 * dónde acabó el navegador). Lee una página cada vez, como el motor.
 */
export async function maxunDrawing(
  pages: Record<string, string | { html: string; url: string }>,
  routes: Record<string, Handler> = {},
) {
  let current = '';
  const drawnPaths: string[] = [];
  const server = await maxun({
    [CREATE]: (req, res, body) => {
      const { name, url } = JSON.parse(body).meta;
      current = url.replace(SITE, '');
      const recording_meta = { id: 'r-1', name, url };
      json(201, { data: { recording_meta } })(req, res, body);
    },
    [EXECUTE]: (req, res, body) => {
      drawnPaths.push(current);
      const page = pages[current] ?? '';
      const data = typeof page === 'string' ? { html: page } : page;
      json(200, { data: { status: 'success', data } })(req, res, body);
    },
    ...routes,
  });
  return { ...server, drawnPaths };
}
