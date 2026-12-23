import { describe, expect, it, vi } from 'vitest';
import {
  createSafeReader,
  RobotsBlockedError,
} from '../../reader/safe-reader.js';
import { createBrowserReader } from './browser-reader.js';
import type { RenderedPage } from './maxun-client.js';

const SITE = 'https://tienda.example';
const PAGE = `${SITE}/moviles`;

type Reply = [status: number, body: string, headers?: Record<string, string>];

/** Lector seguro de verdad sobre una web simulada, y un Maxun simulado. */
function setup(
  routes: Record<string, Reply> = {},
  rendered: Partial<RenderedPage> = {},
) {
  const log: string[] = [];
  const web: Record<string, Reply> = {
    [`${SITE}/robots.txt`]: [200, 'User-agent: *\nDisallow: /privado'],
    [PAGE]: [200, '<div id="app"></div>'],
    ...routes,
  };
  const reader = createSafeReader({
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    sleep: async () => {},
    fetchImpl: async (url) => {
      const [status, body, headers] = web[url] ?? [404, 'no existe'];
      if (!url.endsWith('/robots.txt')) log.push(`web ${url}`);
      return new Response(body, {
        status,
        headers: { 'content-type': 'text/html', ...headers },
      });
    },
  });
  const renderPage = vi.fn(async (url: string): Promise<RenderedPage> => {
    log.push(`maxun ${url}`);
    return { html: '<p>99 USD</p>', finalUrl: null, ...rendered };
  });
  const browser = createBrowserReader({
    reader,
    maxun: { renderPage },
    delayMs: 2000,
    isChallenge: (html) => html.includes('Just a moment'),
    errorStatus: (html) => (html.includes('Too Many') ? 429 : undefined),
    sleep: async (ms) => void log.push(`espera ${ms}`),
  });
  return { browser, renderPage, log };
}

describe('lector con navegador', () => {
  it('comprueba la página, espera y devuelve el HTML ya dibujado', async () => {
    const { browser, log } = setup();
    expect(await browser.readPage(PAGE)).toEqual({
      url: PAGE,
      status: 200,
      html: '<p>99 USD</p>',
    });
    expect(log).toEqual([`web ${PAGE}`, 'espera 2000', `maxun ${PAGE}`]);
  });

  it.each([
    ['robots.txt', `${SITE}/privado/x`, /robots/],
    ['sitio vetado', 'https://www.linkedin.com/x', /denegado/],
    ['IP privada', 'http://127.0.0.1/x', /privad/],
    ['credenciales', 'https://a:b@tienda.example/', /credenciales/],
    ['otro protocolo', 'file:///etc/passwd', /http/],
  ])('%s: no se llama a Maxun', async (_name, url, message) => {
    const { browser, renderPage } = setup();
    await expect(browser.readPage(url)).rejects.toThrow(message);
    expect(renderPage).not.toHaveBeenCalled();
  });

  it('IPv4 privada envuelta en IPv6: no se pide la página', async () => {
    const { browser } = setup();
    await expect(
      browser.readPage('http://[::ffff:127.0.0.1]/'),
    ).rejects.toThrow(/privad/);
  });

  it.each([401, 403, 429, 404, 503])(
    'con un %i no se insiste con el navegador',
    async (status) => {
      const { browser, renderPage } = setup({ [PAGE]: [status, 'no'] });
      expect(await browser.readPage(PAGE)).toMatchObject({ status });
      expect(renderPage).not.toHaveBeenCalled();
    },
  );

  it('una comprobación antirrobots con 200 no se pasa al navegador', async () => {
    const html = '<title>Just a moment</title>';
    const { browser, renderPage } = setup({ [PAGE]: [200, html] });
    expect((await browser.readPage(PAGE)).html).toBe(html);
    expect(renderPage).not.toHaveBeenCalled();
  });

  it('un sitemap se devuelve tal cual: no necesita navegador', async () => {
    const xml = `<?xml version="1.0"?><urlset><url><loc>${PAGE}</loc></url></urlset>`;
    const { browser, renderPage } = setup({
      [PAGE]: [200, xml, { 'content-type': 'application/xml' }],
    });
    expect((await browser.readPage(PAGE)).html).toBe(xml);
    expect(renderPage).not.toHaveBeenCalled();
  });

  it('Maxun recibe la URL a la que redirige el sitio, ya comprobada', async () => {
    const { browser, renderPage } = setup({
      [PAGE]: [302, '', { location: '/telefonos' }],
      [`${SITE}/telefonos`]: [200, '<div></div>'],
    });
    expect((await browser.readPage(PAGE)).url).toBe(`${SITE}/telefonos`);
    expect(renderPage.mock.calls[0][0]).toBe(`${SITE}/telefonos`);
  });

  describe('si el navegador acaba en otra dirección', () => {
    it('del mismo sitio y permitida: se acepta con esa URL', async () => {
      const finalUrl = `${SITE}/nuevo`;
      const { browser, log } = setup(
        { [finalUrl]: [200, '<div></div>'] },
        { finalUrl },
      );
      expect(await browser.readPage(PAGE)).toEqual({
        url: finalUrl,
        status: 200,
        html: '<p>99 USD</p>',
      });
      expect(log.slice(-2)).toEqual(['espera 2000', `web ${finalUrl}`]);
    });

    it('prohibida por robots.txt: se descarta el contenido', async () => {
      const { browser } = setup({}, { finalUrl: `${SITE}/privado/x` });
      await expect(browser.readPage(PAGE)).rejects.toBeInstanceOf(
        RobotsBlockedError,
      );
    });

    it.each([
      'https://otra.example/',
      'http://127.0.0.1/',
      'http://[::ffff:127.0.0.1]/',
      'no-es-url',
    ])('%s: se descarta sin visitarla', async (finalUrl) => {
      const { browser, log } = setup({}, { finalUrl });
      await expect(browser.readPage(PAGE)).rejects.toThrow(/fuera del sitio/);
      expect(log.at(-1)).toBe(`maxun ${PAGE}`);
    });

    it.each([404, 410, 500])(
      'con un %i allí: error de esta página, nunca su estado',
      async (status) => {
        const finalUrl = `${SITE}/otra`;
        const { browser } = setup({ [finalUrl]: [status, 'no'] }, { finalUrl });
        await expect(browser.readPage(PAGE)).rejects.toThrow(
          new RegExp(`no se puede leer.*${status}`),
        );
      },
    );

    it.each([
      ['desafío', '<title>Just a moment</title>', 200],
      ['error 429', 'Too Many Requests', 429],
    ])(
      'con un %s dibujado: se dice sin otra visita',
      async (_n, html, status) => {
        const { browser, log } = setup({}, { html, finalUrl: `${SITE}/otra` });
        expect(await browser.readPage(PAGE)).toEqual({
          url: PAGE,
          status,
          html,
        });
        expect(log.at(-1)).toBe(`maxun ${PAGE}`);
      },
    );

    it('bloqueada: devuelve el bloqueo, no lo que vio el navegador', async () => {
      const finalUrl = `${SITE}/alto`;
      const { browser } = setup({ [finalUrl]: [403, 'no'] }, { finalUrl });
      expect(await browser.readPage(PAGE)).toMatchObject({
        status: 403,
        html: 'no',
      });
    });
  });

  it('cancelada durante la espera: no llega a llamar a Maxun', async () => {
    const abort = new AbortController();
    const renderPage = vi.fn();
    const browser = createBrowserReader({
      reader: {
        readPage: async (url) => {
          abort.abort();
          return { url, status: 200, html: '<div></div>' };
        },
      },
      maxun: { renderPage },
      delayMs: 2000,
      isChallenge: () => false,
      errorStatus: () => undefined,
      signal: abort.signal,
    });
    await expect(browser.readPage(PAGE)).rejects.toThrow();
    expect(renderPage).not.toHaveBeenCalled();
  });
});
