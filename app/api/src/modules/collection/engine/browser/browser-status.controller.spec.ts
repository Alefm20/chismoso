import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserStatusController, BrowserStatusSchema } from './browser-status.controller.js';

const KEY = 'clave-secreta-de-prueba';
let server: Server | undefined;

/** Un Maxun simulado en este equipo; devuelve su dirección. */
async function maxun(status: number) {
  server = createServer((req, res) => {
    res.writeHead(req.headers['x-api-key'] === KEY ? status : 401, { 'content-type': 'application/json' });
    res.end('{"detalle":"dato interno"}');
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const configure = (url: string, key: string) => {
  vi.stubEnv('MAXUN_API_URL', url);
  vi.stubEnv('MAXUN_API_KEY', key);
};
afterEach(() => {
  vi.unstubAllEnvs();
  server?.close();
  server = undefined;
});

describe('GET /collection/browser-status', () => {
  const get = async () => {
    const body = await new BrowserStatusController().get();
    // Nada más que el estado: ni clave, ni dirección, ni lo que contesta Maxun.
    expect(Object.keys(body)).toEqual(['status']);
    return BrowserStatusSchema.parse(body).status;
  };

  it('sin dirección o sin clave: sin configurar', async () => {
    configure('', KEY);
    expect(await get()).toBe('SIN_CONFIGURAR');
    configure('http://127.0.0.1:1', '');
    expect(await get()).toBe('SIN_CONFIGURAR');
  });

  it('contesta: conectado', async () => {
    configure(await maxun(200), KEY);
    expect(await get()).toBe('CONECTADO');
  });

  it('falla, rechaza la clave o no hay nadie: caído', async () => {
    const url = await maxun(500);
    configure(url, KEY);
    expect(await get()).toBe('CAIDO');
    configure(url, 'otra');
    expect(await get()).toBe('CAIDO');
    configure('http://127.0.0.1:1', KEY);
    expect(await get()).toBe('CAIDO');
  });
});
