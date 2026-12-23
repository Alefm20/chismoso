import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  createSafeLookup,
  createWebScraper,
  isDeniedHost,
  isPrivateAddress,
  planCompanyPatch,
  type ScrapeResult,
} from './web-scraper.js';

function html(body: string, head = '') {
  return new Response(`<html><head>${head}</head><body>${body}</body></html>`, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function text(body: string, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
}

const HOME = `
  <p>Somos una agencia de desarrollo web en Valencia.</p>
  <a href="/nosotros">Nosotros</a>
  <a href="/contacto">Contacto</a>
  <a href="/trabaja-con-nosotros">Trabaja con nosotros</a>
  <a href="/privado/panel">Panel</a>
  <a href="https://www.linkedin.com/company/acme">LinkedIn</a>
  <a href="https://otro-dominio.example/x">Fuera</a>
  <script src="/wp-content/themes/acme/app.js"></script>
`;

function site(overrides: Record<string, () => Response> = {}) {
  const routes: Record<string, () => Response> = {
    'https://acme.example/robots.txt': () => text('User-agent: *\nDisallow: /contacto\nDisallow: /privado'),
    'https://acme.example/': () =>
      html(HOME, '<meta name="description" content="Agencia web en Valencia"><meta name="generator" content="WordPress 6.5">'),
    'https://acme.example/nosotros': () => html('<p>Trabajamos con React y TypeScript.</p><a href="mailto:hola@acme.example">hola@acme.example</a>'),
    'https://acme.example/contacto': () => html('<p>info@acme.example</p>'),
    'https://acme.example/trabaja-con-nosotros': () =>
      html('<h1>Únete al equipo</h1><p>Buscamos desarrollador frontend. Escríbenos a empleo@acme.example</p><a href="tel:+34 961 234 567">Llámanos</a><a href="https://boards.greenhouse.io/acme">Ofertas</a>'),
    ...overrides,
  };
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = (input as string);
    const route = routes[url];
    if (!route) return text('not found', 404);
    return route();
  });
  return fetchImpl;
}

const publicLookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);

describe('web scraper (RULE-008)', () => {
  it('respeta robots.txt, extrae description, emails, teléfono, tecnologías, linkedin y careers', async () => {
    const fetchImpl = site();
    const scraper = createWebScraper({ fetchImpl, lookup: publicLookup, sleep: async () => {}, catalog: ['React', 'TypeScript', 'Go', 'PHP'] });
    const r = await scraper.scrape('https://acme.example/');

    const fetched = fetchImpl.mock.calls.map((c) => (c[0] as string));
    expect(fetched).not.toContain('https://acme.example/contacto');
    expect(fetched).not.toContain('https://acme.example/privado/panel');
    expect(fetched.some((u) => u.includes('linkedin.com'))).toBe(false);
    expect(fetched.some((u) => u.includes('otro-dominio'))).toBe(false);
    expect(r.blockedByRobots).toContain('https://acme.example/contacto');
    expect(r.pagesVisited).toEqual(
      expect.arrayContaining(['https://acme.example/', 'https://acme.example/nosotros', 'https://acme.example/trabaja-con-nosotros']),
    );
    expect(r.description).toBe('Agencia web en Valencia');
    expect(r.emails).toEqual(
      expect.arrayContaining([
        { value: 'hola@acme.example', sourceUrl: 'https://acme.example/nosotros' },
        { value: 'empleo@acme.example', sourceUrl: 'https://acme.example/trabaja-con-nosotros' },
      ]),
    );
    expect(r.emails.filter((e) => e.value === 'hola@acme.example')).toHaveLength(1);
    expect(r.emails.some((e) => e.value === 'info@acme.example')).toBe(false);
    expect(r.phones).toEqual([{ value: '+34 961 234 567', sourceUrl: 'https://acme.example/trabaja-con-nosotros' }]);
    // WordPress (firma HTML) se mapea a PHP del catálogo DEC-036.
    expect(r.technologies).toEqual(expect.arrayContaining(['PHP', 'React', 'TypeScript']));
    expect(r.technologies).not.toContain('WordPress');
    expect(r.technologies).not.toContain('Go');
    expect(r.linkedinUrl).toBe('https://www.linkedin.com/company/acme');
    // Detecta el tablero ATS enlazado sin visitarlo (es otro dominio).
    expect(r.atsBoards).toEqual([{ provider: 'GREENHOUSE', token: 'acme' }]);
    expect(fetched.some((u) => u.includes('greenhouse'))).toBe(false);
    expect(r.careers).toEqual([
      expect.objectContaining({ url: 'https://acme.example/trabaja-con-nosotros', excerpt: expect.stringContaining('Únete al equipo') }),
    ]);
  });

  it('no visita nada si robots.txt prohíbe todo', async () => {
    const fetchImpl = site({ 'https://acme.example/robots.txt': () => text('User-agent: *\nDisallow: /') });
    const scraper = createWebScraper({ fetchImpl, lookup: publicLookup, sleep: async () => {} });
    const r = await scraper.scrape('https://acme.example/');
    expect(r.pagesVisited).toEqual([]);
    expect(r.blockedByRobots).toEqual(['https://acme.example/']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rechaza dominios de la lista de denegación sin hacer peticiones', async () => {
    const fetchImpl = site();
    const scraper = createWebScraper({ fetchImpl, lookup: publicLookup, sleep: async () => {} });
    await expect(scraper.scrape('https://www.linkedin.com/company/acme')).rejects.toThrow(/denegado/);
    await expect(scraper.scrape('https://maps.google.es/x')).rejects.toThrow(/denegado/);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(isDeniedHost('es.indeed.com')).toBe(true);
    expect(isDeniedHost('glassdoor.co.uk')).toBe(true);
    expect(isDeniedHost('acme.example')).toBe(false);
  });

  it('rechaza IP literal privada y protocolos no http sin hacer peticiones', async () => {
    const fetchImpl = site();
    const scraper = createWebScraper({ fetchImpl, lookup: publicLookup, sleep: async () => {} });
    await expect(scraper.scrape('http://127.0.0.1/')).rejects.toThrow(/privad/);
    await expect(scraper.scrape('ftp://acme.example/')).rejects.toThrow(/http/);
    expect(fetchImpl).not.toHaveBeenCalled();
    for (const ip of ['169.254.169.254', '192.168.1.1', '172.16.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0', '100.64.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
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
      const scraper = createWebScraper({ lookup, sleep: async () => {} });
      await expect(scraper.scrape(`http://intranet.acme.example:${port}/`)).rejects.toThrow(/privad/);
      expect(hits).toBe(0);
      expect(lookup).toHaveBeenCalled();
    } finally {
      server.close();
    }
  });

  it('guarda solo emails del dominio de la empresa y descarta placeholders', async () => {
    const fetchImpl = site({
      'https://acme.example/': () =>
        html(
          `<p>Escríbenos: hola@acme.example, ventas@www.acme.example, socio@partner.com, juan@gmail.com,
           tu@acme.example, email@acme.example, demo@example.com, info@correo.com,
           abc123@sentry.io, x@sentry.wixpress.com</p>`,
        ),
    });
    const scraper = createWebScraper({ fetchImpl, lookup: publicLookup, sleep: async () => {} });
    const r = await scraper.scrape('https://acme.example/');
    expect(r.emails.map((e) => e.value).sort()).toEqual(['hola@acme.example', 'ventas@www.acme.example']);
  });

  it('solo toma LinkedIn de hosts linkedin.com reales', async () => {
    const fetchImpl = site({
      'https://acme.example/': () =>
        html(
          '<a href="https://evil.example/linkedin.com/company/x">a</a><a href="https://notlinkedin.com/company/y">b</a><a href="https://es.linkedin.com/company/acme/">c</a>',
        ),
    });
    const scraper = createWebScraper({ fetchImpl, lookup: publicLookup, sleep: async () => {} });
    const r = await scraper.scrape('https://acme.example/');
    expect(r.linkedinUrl).toBe('https://es.linkedin.com/company/acme');
  });

  it('respeta el charset de Content-Type y de <meta charset>', async () => {
    const latin1 = (body: string, contentType: string) =>
      new Response(Buffer.from(`<html><head>${body}</head><body></body></html>`, 'latin1'), {
        status: 200,
        headers: { 'content-type': contentType },
      });
    const viaHeader = site({
      'https://acme.example/': () => latin1('<meta name="description" content="Compañía de diseño">', 'text/html; charset=ISO-8859-1'),
    });
    const r1 = await createWebScraper({ fetchImpl: viaHeader, lookup: publicLookup, sleep: async () => {} }).scrape('https://acme.example/');
    expect(r1.description).toBe('Compañía de diseño');
    const viaMeta = site({
      'https://acme.example/': () =>
        latin1('<meta charset="iso-8859-1"><meta name="description" content="Compañía de diseño">', 'text/html'),
    });
    const r2 = await createWebScraper({ fetchImpl: viaMeta, lookup: publicLookup, sleep: async () => {} }).scrape('https://acme.example/');
    expect(r2.description).toBe('Compañía de diseño');
  });

  it('aplica robots.txt del origen final tras redirección a www', async () => {
    const fetchImpl = site({
      'https://acme.example/': () => new Response(null, { status: 301, headers: { location: 'https://www.acme.example/' } }),
      'https://www.acme.example/robots.txt': () => text('User-agent: *\nDisallow: /'),
      'https://www.acme.example/': () => html('<p>home</p>'),
    });
    const scraper = createWebScraper({ fetchImpl, lookup: publicLookup, sleep: async () => {} });
    const r = await scraper.scrape('https://acme.example/');
    const fetched = fetchImpl.mock.calls.map((c) => c[0] as string);
    expect(fetched).toContain('https://www.acme.example/robots.txt');
    expect(fetched).not.toContain('https://www.acme.example/');
    expect(r.pagesVisited).toEqual([]);
    expect(r.blockedByRobots).toContain('https://www.acme.example/');
  });

  it('no sigue redirecciones a otro dominio', async () => {
    const fetchImpl = site({
      'https://acme.example/': () => new Response(null, { status: 301, headers: { location: 'https://evil.example/' } }),
    });
    const scraper = createWebScraper({ fetchImpl, lookup: publicLookup, sleep: async () => {} });
    const r = await scraper.scrape('https://acme.example/');
    expect(fetchImpl.mock.calls.map((c) => (c[0] as string))).not.toContain('https://evil.example/');
    expect(r.errors[0]).toMatch(/otro dominio/);
  });

  it('espera el intervalo mínimo entre peticiones al mismo dominio', async () => {
    let clock = 0;
    const waits: number[] = [];
    const scraper = createWebScraper({
      fetchImpl: site(),
      lookup: publicLookup,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
      minIntervalMs: 1500,
    });
    await scraper.scrape('https://acme.example/');
    // robots + home + 2 internas visitables = 4 peticiones, 3 esperas.
    expect(waits).toEqual([1500, 1500, 1500]);
  });
});

describe('planCompanyPatch', () => {
  const scrape: ScrapeResult = {
    pagesVisited: [],
    blockedByRobots: [],
    errors: [],
    description: 'Desc de la web',
    technologies: ['react', 'WordPress'],
    emails: [],
    phones: [{ value: '+34 600', sourceUrl: 'https://a.example/' }],
    linkedinUrl: 'https://www.linkedin.com/company/a',
    careers: [],
    atsBoards: [],
    industry: 'Desarrollo de software',
  };

  it('rellena solo campos vacíos y une tecnologías normalizadas', () => {
    const patch = planCompanyPatch(
      { description: 'Manual', industry: null, phone: null, linkedinUrl: null, technologies: ['React'] },
      scrape,
    );
    expect(patch).toEqual({
      industry: 'Desarrollo de software',
      phone: '+34 600',
      linkedinUrl: 'https://www.linkedin.com/company/a',
      technologies: ['React', 'WordPress'],
    });
  });

  it('no devuelve nada si todo está relleno', () => {
    const patch = planCompanyPatch(
      { description: 'x', industry: 'y', phone: 'z', linkedinUrl: 'https://l.example', technologies: ['React', 'wordpress'] },
      scrape,
    );
    expect(patch).toEqual({});
  });
});
