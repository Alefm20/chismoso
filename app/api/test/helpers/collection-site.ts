import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { RecipeProcess, type ProcessOptions } from '../../src/modules/collection/recipe-process.js';

export type Product = { sku?: string; path?: string; title?: string; price?: string; stock?: string; seller?: string };
export type SiteState = { products: Product[]; status?: number; robots?: string; body?: string; hold?: boolean };

const card = (p: Product, i: number) =>
  `<div class="card"${p.sku ? ` data-id="${p.sku}"` : ''}><a href="${p.path ?? `/p/${p.sku ?? i}`}">${p.title ?? `Producto ${p.sku ?? i}`}</a>` +
  `<b>${p.price ?? ''}</b>${p.stock ? `<i>${p.stock}</i>` : ''}${p.seller ? `<u>${p.seller}</u>` : ''}</div>`;

/** Varias tiendas en un solo servidor local, cada una con su nombre (`x-sitio`). */
export async function localSites() {
  const sites = new Map<string, SiteState>();
  const calls: string[] = [];
  /** Lecturas simultáneas de cada tienda que se quedaron esperando. */
  const held = new Map<string, ServerResponse[]>();
  const server = createServer((req, res) => {
    const host = String(req.headers['x-sitio']);
    const site = sites.get(host);
    calls.push(`${host}${req.url}`);
    const send = (status: number, body: string, type = 'text/html') => {
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8` });
      res.end(body);
    };
    if (!site) return send(404, 'no existe');
    if (req.url === '/robots.txt') return send(200, site.robots ?? 'User-agent: *\nAllow: /', 'text/plain');
    if (site.hold) {
      held.set(host, [...(held.get(host) ?? []), res]);
      return;
    }
    send(site.status ?? 200, site.body ?? `<title>Tienda</title>${site.products.map(card).join('')}`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    sites, calls, held, port,
    pages: (host: string) => calls.filter((c) => c.startsWith(host) && !c.endsWith('/robots.txt')).length,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
/** El lanzador de verdad con el hijo de pruebas. */
export const testProcess = (port: number, options: Partial<ProcessOptions> = {}, ...mode: string[]) =>
  new RecipeProcess({
    script: file('./collection-child.ts'),
    nodeArgs: ['--import', file('../fixtures/ts-hooks.mjs')],
    args: [String(port), ...mode],
    ...options,
  });

const css = (path: string, attr?: string) => ({ from: 'css', path, ...(attr ? { attr } : {}) });
/** Receta de una sola página para `host`. */
export const siteRecipe = (host: string, changes: object = {}) => ({
  version: 1,
  method: 'html',
  entryUrls: [`https://${host}/`],
  pagination: { type: 'none' },
  item: { path: '.card', link: css('a', 'href') },
  fields: { title: css('a'), price: css('b'), currency: css('b'), sku: css(':scope', 'data-id'), availability: css('i'), seller: css('u') },
  validation: { minItems: 1, required: ['title'] },
  limits: { delayMs: 1500, maxPages: 20, maxMinutes: 1 },
  ...changes,
});
