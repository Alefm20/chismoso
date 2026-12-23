import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as sample from '../fixtures/tiodomin.samples.js';

export interface SeenRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: IncomingHttpHeaders;
  body: string;
}

export type Handler = (request: SeenRequest, response: ServerResponse) => unknown;

export const reply = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(typeof body === 'string' ? body : JSON.stringify(body));
};

export const USER = 'lector@example.test';
export const PASSWORD = 'clave-inventada-123';

/** Tienda simulada en local. `routes` va por ruta; lo que no está da 404. */
export async function fakeStore(routes: Record<string, Handler> = {}) {
  const requests: SeenRequest[] = [];
  let logins = 0;
  const all: Record<string, Handler> = {
    '/api/login': (_, res) => reply(res, 200, sample.login(`token-${++logins}`)),
    ...routes,
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://local');
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const seen: SeenRequest = {
        method: req.method!,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        headers: req.headers,
        body,
      };
      requests.push(seen);
      // La tienda solo abre sesión a su propia web; aquí se manda siempre, por si acaso.
      res.setHeader('set-cookie', 'laravel_session=abc; path=/');
      const handler = all[url.pathname];
      if (handler) handler(seen, res);
      else reply(res, 404, { message: 'Product not found.', data: [] });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    paths: () => requests.map((r) => `${r.method} ${r.path}`),
    async close() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}
