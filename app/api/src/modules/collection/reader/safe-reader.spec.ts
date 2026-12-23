import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { createSafeLookup, createSafeReader, isDeniedHost, isPrivateAddress, RobotsBlockedError, type SafeReaderDeps } from './safe-reader.js';

const HOME = 'https://acme.example/';

function html(body: string, head = '', status = 200) {
  return new Response(`<html><head>${head}</head><body>${body}</body></html>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function text(body: string, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
}

function site(overrides: Record<string, () => Response> = {}) {
  const routes: Record<string, () => Response> = {
    [`${HOME}robots.txt`]: () => text('User-agent: *\nDisallow: /privado'),
    [HOME]: () => html('<p>Portada</p>'),
    [`${HOME}tienda`]: () => html('<p>Tienda</p>'),
    ...overrides,
  };
  return vi.fn<typeof fetch>(async (input) => routes[input as string]?.() ?? text('not found', 404));
}

const publicLookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
const reader = (fetchImpl: ReturnType<typeof site>, deps: SafeReaderDeps = {}) =>
  createSafeReader({ fetchImpl, lookup: publicLookup, sleep: async () => {}, ...deps });
const fetched = (f: ReturnType<typeof site>) => f.mock.calls.map((c) => c[0] as string);

describe('lector seguro de páginas (RULE-008)', () => {
  it('devuelve url, status y html de una página permitida, sin el fragmento', async () => {
    const page = await reader(site()).readPage(`${HOME}tienda#ofertas`);
    expect(page).toEqual({ url: `${HOME}tienda`, status: 200, html: expect.stringContaining('<p>Tienda</p>') });
  });

  it('una respuesta con error conserva su status; sin HTML, el cuerpo va vacío', async () => {
    const fetchImpl = site({ [`${HOME}caida`]: () => html('<p>Mantenimiento</p>', '', 503) });
    const r = reader(fetchImpl);
    expect(await r.readPage(`${HOME}no-existe`)).toEqual({ url: `${HOME}no-existe`, status: 404, html: '' });
    expect(await r.readPage(`${HOME}caida`)).toMatchObject({ status: 503, html: expect.stringContaining('Mantenimiento') });
  });

  it('rechaza lo que no es HTML y las URL no válidas', async () => {
    const fetchImpl = site({ [`${HOME}datos`]: () => text('a,b') });
    await expect(reader(fetchImpl).readPage(`${HOME}datos`)).rejects.toThrow(/no es HTML/);
    await expect(reader(fetchImpl).readPage('no-es-url')).rejects.toThrow(/URL no válida/);
  });

  it.each(['application/json', 'application/json; charset=utf-8', 'application/ld+json', 'application/xml', 'text/xml; charset=utf-8', 'application/rss+xml'])(
    'admite %s: el cuerpo de texto va en html',
    async (type) => {
      const fetchImpl = site({ [`${HOME}datos`]: () => new Response('{"precio": "año"}', { headers: { 'content-type': type } }) });
      expect(await reader(fetchImpl).readPage(`${HOME}datos`)).toEqual({ url: `${HOME}datos`, status: 200, html: '{"precio": "año"}' });
      const accept = (fetchImpl.mock.calls.at(-1)![1]!.headers as Record<string, string>).Accept;
      for (const t of ['text/html', 'application/json', 'application/*+json', 'application/xml', 'text/xml', 'application/*+xml']) expect(accept.split(',')).toContain(t);
    },
  );

  it.each(['image/png', 'image/svg+xml', 'application/pdf', 'application/octet-stream', 'application/gzip', 'application/x-json-fake', ''])('sigue rechazando %j', async (type) => {
    const fetchImpl = site({ [`${HOME}datos`]: () => new Response(Buffer.from('x'), { headers: type ? { 'content-type': type } : {} }) });
    await expect(reader(fetchImpl).readPage(`${HOME}datos`)).rejects.toThrow(/no es HTML/);
  });

  it('un error con cuerpo JSON conserva status y cuerpo', async () => {
    const fetchImpl = site({ [`${HOME}api`]: () => new Response('{"error":1}', { status: 429, headers: { 'content-type': 'application/json' } }) });
    expect(await reader(fetchImpl).readPage(`${HOME}api`)).toEqual({ url: `${HOME}api`, status: 429, html: '{"error":1}' });
  });

  it('respeta robots.txt: la página prohibida no se pide', async () => {
    const fetchImpl = site();
    await expect(reader(fetchImpl).readPage(`${HOME}privado/panel`)).rejects.toBeInstanceOf(RobotsBlockedError);
    expect(fetched(fetchImpl)).toEqual([`${HOME}robots.txt`]);
  });

  it('robots.txt ausente (4xx) permite; inaccesible (5xx) bloquea', async () => {
    const missing = site({ [`${HOME}robots.txt`]: () => text('', 404) });
    expect((await reader(missing).readPage(HOME)).status).toBe(200);
    const down = site({ [`${HOME}robots.txt`]: () => text('', 503) });
    await expect(reader(down).readPage(HOME)).rejects.toBeInstanceOf(RobotsBlockedError);
  });

  it('rechaza dominios de la lista de denegación sin hacer peticiones', async () => {
    const fetchImpl = site();
    const r = reader(fetchImpl);
    await expect(r.readPage('https://www.linkedin.com/company/acme')).rejects.toThrow(/denegado/);
    await expect(r.readPage('https://maps.google.es/x')).rejects.toThrow(/denegado/);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(isDeniedHost('m.facebook.com')).toBe(true);
    expect(isDeniedHost('google.co.uk')).toBe(true);
    expect(isDeniedHost('acme.example')).toBe(false);
  });

  it('rechaza IP literal privada, credenciales y protocolos no http sin hacer peticiones', async () => {
    const fetchImpl = site();
    const r = reader(fetchImpl);
    await expect(r.readPage('http://127.0.0.1/')).rejects.toThrow(/privad/);
    await expect(r.readPage('ftp://acme.example/')).rejects.toThrow(/http/);
    await expect(r.readPage('https://user:secreto@acme.example/')).rejects.toThrow(/credenciales/);
    expect(fetchImpl).not.toHaveBeenCalled();
    for (const ip of ['169.254.169.254', '192.168.1.1', '172.16.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0', '100.64.0.1', '192.0.0.1', '192.0.0.255', '192.0.2.1', '192.0.2.255']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
  });

  // Las mismas direcciones locales escritas o incrustadas de otras formas.
  const LOCAL_V6 = [
    '::ffff:7f00:1', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:7f00:1', '::ffff:0a00:0001', '::FFFF:192.168.1.1', // mapeadas
    '::7f00:1', '::127.0.0.1', '::1', '0:0:0:0:0:0:0:1', '::', // ::/96
    '64:ff9b::7f00:1', '64:ff9b::10.0.0.1', '0064:ff9b::a9fe:a9fe', '64:ff9b:1::1', // NAT64
    '2002:7f00:1::', '2002:a9fe:a9fe::1', // 6to4
    'fec0::1', 'feff::1', 'fe80::1', 'fe80::1%lo0', 'fc00::1', 'fdff::1', 'ff02::1', '2001:db8::1', '2001:0db8::1',
  ];

  it.each(LOCAL_V6)('SSRF: %s es local, como IP literal y como resultado del DNS', async (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
    if (!ip.includes('%')) {
      const literal = site();
      await expect(reader(literal).readPage(`http://[${ip}]/`)).rejects.toThrow(/privad/);
      expect(literal).not.toHaveBeenCalled();
    }
    const lookup = vi.fn(async () => [{ address: ip, family: 6 }]);
    await expect(createSafeReader({ lookup, sleep: async () => {} }).readPage('http://intranet.acme.example/')).rejects.toThrow(/privad/);
    expect(lookup).toHaveBeenCalled();
  });

  it('las direcciones públicas siguen permitidas', () => {
    for (const ip of ['93.184.216.34', '8.8.8.8', '192.0.78.24', '192.0.1.1', '192.0.3.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4003:80f::200e', '2001:4860:4860::8888']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it('con el fetch real, [::ffff:127.0.0.1] no llega al servidor local', async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits++;
      res.setHeader('content-type', 'text/html');
      res.end('secreto');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      await expect(createSafeReader({ sleep: async () => {} }).readPage(`http://[::ffff:127.0.0.1]:${port}/`)).rejects.toThrow(/privad/);
      expect(hits).toBe(0);
    } finally {
      server.close();
    }
  });

  it('valida la IP en cada conexión: DNS rebinding (pública y luego 127.0.0.1) se rechaza', async () => {
    const lookup = vi
      .fn()
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }])
      .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);
    const safe = createSafeLookup(lookup);
    const connect = () =>
      new Promise<string>((resolve, reject) =>
        safe('acme.example', {}, (err, address) => (err ? reject(err) : resolve(address as string))),
      );
    await expect(connect()).resolves.toBe('93.184.216.34');
    await expect(connect()).rejects.toThrow(/privad/);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('con el fetch real, un host que resuelve a loopback no llega a conectar (SSRF)', async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits++;
      res.end('secreto');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      const lookup = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }]);
      await expect(createSafeReader({ lookup, sleep: async () => {} }).readPage(`http://intranet.acme.example:${port}/`)).rejects.toThrow(/privad/);
      expect(hits).toBe(0);
      expect(lookup).toHaveBeenCalled();
    } finally {
      server.close();
    }
  });

  it('respeta el charset de Content-Type y de <meta charset>', async () => {
    const latin1 = (head: string, contentType: string) =>
      new Response(Buffer.from(`<html><head>${head}</head><body>Compañía de diseño</body></html>`, 'latin1'), {
        status: 200,
        headers: { 'content-type': contentType },
      });
    const viaHeader = site({ [HOME]: () => latin1('', 'text/html; charset=ISO-8859-1') });
    expect((await reader(viaHeader).readPage(HOME)).html).toContain('Compañía de diseño');
    const viaMeta = site({ [HOME]: () => latin1('<meta charset="iso-8859-1">', 'text/html') });
    expect((await reader(viaMeta).readPage(HOME)).html).toContain('Compañía de diseño');
  });

  it('aplica robots.txt del origen final tras redirección a www', async () => {
    const fetchImpl = site({
      [HOME]: () => new Response(null, { status: 301, headers: { location: 'https://www.acme.example/' } }),
      'https://www.acme.example/robots.txt': () => text('User-agent: *\nDisallow: /'),
      'https://www.acme.example/': () => html('<p>home</p>'),
    });
    await expect(reader(fetchImpl).readPage(HOME)).rejects.toMatchObject({ url: 'https://www.acme.example/' });
    expect(fetched(fetchImpl)).toContain('https://www.acme.example/robots.txt');
    expect(fetched(fetchImpl)).not.toContain('https://www.acme.example/');
  });

  it('no sigue redirecciones a otro dominio', async () => {
    const fetchImpl = site({ [HOME]: () => new Response(null, { status: 301, headers: { location: 'https://evil.example/' } }) });
    await expect(reader(fetchImpl).readPage(HOME)).rejects.toThrow(/otro dominio/);
    expect(fetched(fetchImpl)).not.toContain('https://evil.example/');
  });

  it('lee páginas de más de 1 MB y corta las que pasan de 5 MB', async () => {
    const big = site({ [HOME]: () => html('x'.repeat(4_900_000)) });
    expect((await reader(big).readPage(HOME)).html.length).toBeGreaterThan(4_900_000);
    const huge = site({ [HOME]: () => html('x'.repeat(5_000_001)) });
    await expect(reader(huge).readPage(HOME)).rejects.toThrow(/demasiado grande/);
  });

  it('robots.txt mantiene su tope de 1 MB: si lo pasa, no se lee la página', async () => {
    const fetchImpl = site({ [`${HOME}robots.txt`]: () => text(`User-agent: *\nDisallow:\n#${'x'.repeat(1_000_001)}`) });
    await expect(reader(fetchImpl).readPage(HOME)).rejects.toBeInstanceOf(RobotsBlockedError);
  });

  it('espera el intervalo mínimo entre peticiones al mismo sitio', async () => {
    let clock = 0;
    const waits: number[] = [];
    const r = reader(site(), {
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
      minIntervalMs: 1500,
    });
    await r.readPage(HOME);
    await r.readPage(`${HOME}tienda`);
    // robots + portada + tienda = 3 peticiones, 2 esperas.
    expect(waits).toEqual([1500, 1500]);
  });
});
