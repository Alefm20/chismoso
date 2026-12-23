// Resumen de una página para que el asistente escriba su receta: datos estructurados,
// rejillas que se repiten, enlaces y texto recortado. Nunca el HTML ni sus scripts.
// Se hace en el proceso hijo (el HTML es ajeno) y todo lo que sale son datos de la web,
// nunca instrucciones: sin teléfonos, sin caracteres invisibles y con tope de tamaño.
import type { CheerioAPI } from 'cheerio';
import { z } from 'zod';
import { maskPhones } from '../../market/phone-mask.js';
import { loadDocument } from '../engine/load-document.js';
import { canonicalUrl, parseWebUrl, sameSite } from '../recipe/site-url.js';

export const MAX_DIGEST_BYTES = 30_000;
const NOISE = 'script, style, noscript, template, iframe, object, embed, svg, [hidden], [aria-hidden="true"], [style*="display:none"], [style*="display: none"]';
// Sin exigir espacio: al juntar los textos de una tarjeta quedan pegados.
const PRICE = /(?:[$€]|cup|usd|mlc|eur|mn)\s?\d|\d\s?(?:[$€]|cup|usd|mlc|eur|mn)/i;
const REFERENCE_KEY = /^(sku|mpn|gtin\d*|productid|identifier|id)$/i;
const MIN_REPEATS = 3;
const MAX_NODES = 60_000;

const Str = z.string().max(4100);
const LinkSchema = z.strictObject({ text: Str, url: Str });
export const PageDigestSchema = z.strictObject({
  url: Str.describe('Dirección final, tras las redirecciones'),
  status: z.number().int(),
  kind: z.enum(['html', 'json', 'xml']),
  bytes: z.number().int().describe('Tamaño de la página original'),
  title: Str.nullable(),
  jsonLd: z.strictObject({
    types: z.array(Str).max(30),
    products: z.number().int().describe('Productos en datos estructurados (JSON-LD)'),
    samples: z.array(z.unknown()).max(2),
  }),
  grids: z
    .array(
      z.strictObject({
        selector: Str.describe('Contenedor que se repite'),
        count: z.number().int(),
        hasPrice: z.boolean(),
        fields: z.array(z.strictObject({ selector: Str, text: Str, attrs: z.record(z.string(), Str) })).max(20).describe('Lo que hay dentro del primero'),
      }),
    )
    .max(5),
  links: z.array(LinkSchema).max(60).describe('Enlaces del mismo sitio'),
  nextLink: z.strictObject({ selector: Str, url: Str }).nullable(),
  sitemap: z.strictObject({ total: z.number().int(), sample: z.array(Str).max(25), prefixes: z.array(z.strictObject({ path: Str, count: z.number().int() })).max(15) }).nullable(),
  json: z.unknown().describe('Muestra recortada si la página es JSON'),
  text: Str,
  truncated: z.boolean(),
});
export type PageDigest = z.infer<typeof PageDigestSchema>;

/** Una línea, sin caracteres de control ni invisibles y sin teléfonos. */
export function clean(text: string, max: number, reference = false): string {
  const line = text.slice(0, max * 4).replace(/[\p{Cf}\p{Cs}]/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return maskPhones(line, reference ? 'reference' : 'text').slice(0, max);
}

/** La forma de un JSON ajeno con pocos ejemplos: sin listas largas ni textos enteros. */
function shrink(value: unknown, depth = 0, key = ''): unknown {
  if (typeof value === 'string') return clean(value, 160, REFERENCE_KEY.test(key));
  if (typeof value !== 'object' || value === null) return value;
  if (depth >= 7) return '…';
  if (Array.isArray(value)) {
    const out = value.slice(0, 2).map((v) => shrink(v, depth + 1, key));
    return value.length > 2 ? [...out, `… ${value.length} en total`] : out;
  }
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([k, v]) => [clean(k, 60), shrink(v, depth + 1, k)]));
}

type Node = { type: string; name?: string; attribs?: Record<string, string>; children?: Node[] };
const isTag = (n: Node): boolean => n.type === 'tag';
const NAME = /^[a-z][\w-]{0,60}$/i;

/** Selector corto de un elemento: etiqueta y hasta dos clases que no parezcan generadas. */
function selectorOf(node: Node): string {
  const classes = (node.attribs?.class ?? '').split(/\s+/).filter((c) => NAME.test(c) && !/\d{3,}/.test(c)).slice(0, 2);
  return [node.name ?? '', ...classes].join('.');
}

type Grid = { selector: string; count: number; first: Node };
function findGrids(root: Node): Grid[] {
  const grids = new Map<string, Grid>();
  const queue: Node[] = [root];
  for (let i = 0; i < queue.length && i < MAX_NODES; i++) {
    const groups = new Map<string, Node[]>();
    for (const child of queue[i].children ?? []) {
      if (!isTag(child)) continue;
      queue.push(child);
      const selector = selectorOf(child);
      if (NAME.test(selector) && !['li', 'tr', 'article', 'div'].includes(selector)) continue;
      const same = groups.get(selector);
      if (same) same.push(child);
      else groups.set(selector, [child]);
    }
    for (const [selector, nodes] of groups) {
      if (nodes.length < MIN_REPEATS) continue;
      const known = grids.get(selector);
      if (known) known.count += nodes.length;
      else grids.set(selector, { selector, count: nodes.length, first: nodes[0] });
    }
  }
  return [...grids.values()].sort((a, b) => b.count - a.count).slice(0, 40);
}

const KEPT_ATTRS = /^(href|content|itemprop|data-(?:id|sku|price|product[\w-]*|name|currency|stock))$/;

function describeGrid($: CheerioAPI, grid: Grid, pageUrl: string) {
  const fields: PageDigest['grids'][number]['fields'] = [];
  const read = (node: Node, selector: string) => {
    const attrs = Object.fromEntries(
      Object.entries(node.attribs ?? {}).filter(([k]) => KEPT_ATTRS.test(k)).slice(0, 6)
        .map(([k, v]) => [k, k === 'href' ? clean(parseWebUrl(v, pageUrl)?.toString() ?? '', 300) : clean(v, 120, k !== 'content')]),
    );
    const own = (node.children ?? []).some((c) => c.type === 'text' && (c as { data?: string }).data?.trim());
    const text = own ? clean($(node as never).text(), 160) : '';
    if (text || Object.keys(attrs).length > 0) fields.push({ selector, text, attrs });
  };
  read(grid.first, ':scope');
  const queue = [...(grid.first.children ?? [])];
  for (let i = 0; i < queue.length && i < 300 && fields.length < 20; i++) {
    if (!isTag(queue[i])) continue;
    read(queue[i], selectorOf(queue[i]));
    queue.push(...(queue[i].children ?? []));
  }
  return { selector: grid.selector, count: grid.count, hasPrice: PRICE.test($(grid.first as never).text().slice(0, 4000)), fields };
}

function readJsonLd($: CheerioAPI): PageDigest['jsonLd'] {
  const types = new Set<string>();
  const products: unknown[] = [];
  const walk = (node: unknown, depth: number) => {
    if (depth > 8 || typeof node !== 'object' || node === null) return;
    if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1));
    const kinds = [(node as Record<string, unknown>)['@type']].flat().filter((t): t is string => typeof t === 'string');
    for (const t of kinds) if (types.size < 30) types.add(clean(t, 80));
    if (kinds.some((t) => /(^|\/)Product$/.test(t))) return void products.push(node);
    for (const k of ['@graph', 'mainEntity', 'itemListElement', 'item']) if (Object.hasOwn(node, k)) walk((node as Record<string, unknown>)[k], depth + 1);
  };
  $('script[type="application/ld+json"]').each((_, s) => {
    try {
      walk(JSON.parse($(s).text()), 0);
    } catch {
      // Un bloque roto no aporta nada al resumen.
    }
  });
  return { types: [...types], products: products.length, samples: products.slice(0, 2).map((p) => shrink(p)) };
}

function readLinks($: CheerioAPI, pageUrl: string): PageDigest['links'] {
  const seen = new Map<string, string>();
  $('a[href]').each((_, a) => {
    if (seen.size >= 60) return false;
    const url = parseWebUrl($(a).attr('href') ?? '', pageUrl);
    if (!url || !sameSite(url, pageUrl)) return;
    const key = canonicalUrl(url);
    if (key.length <= 300 && !seen.has(key)) seen.set(key, clean($(a).text(), 80));
  });
  return [...seen].map(([url, text]) => ({ url: clean(url, 300), text }));
}

function readNext($: CheerioAPI, pageUrl: string): PageDigest['nextLink'] {
  for (const selector of ['link[rel="next"]', 'a[rel="next"]', 'a.next', '.next a', '.pagination-next a']) {
    const url = parseWebUrl($(selector).first().attr('href') ?? '', pageUrl);
    if ($(selector).length > 0 && url && sameSite(url, pageUrl)) return { selector, url: clean(url.toString(), 300) };
  }
  return null;
}

function readSitemap($: CheerioAPI): PageDigest['sitemap'] {
  const all = $('loc').toArray().map((l) => $(l).text().trim());
  if (all.length === 0) return null;
  const prefixes = new Map<string, number>();
  for (const loc of all) {
    const first = parseWebUrl(loc)?.pathname.split('/')[1];
    if (first !== undefined) prefixes.set(`/${first}`, (prefixes.get(`/${first}`) ?? 0) + 1);
  }
  return {
    total: all.length,
    sample: all.slice(0, 25).map((l) => clean(l, 300)),
    prefixes: [...prefixes].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([path, count]) => ({ path: clean(path, 100), count })),
  };
}

export function digestPage(page: { url: string; status: number; html: string }): PageDigest {
  const body = page.html.trimStart();
  const digest: PageDigest = {
    url: clean(page.url, 2000), status: page.status, kind: 'html', bytes: Buffer.byteLength(page.html), title: null,
    jsonLd: { types: [], products: 0, samples: [] }, grids: [], links: [], nextLink: null, sitemap: null, json: null, text: '', truncated: false,
  };
  if (/^[[{]/.test(body)) {
    try {
      digest.json = shrink(JSON.parse(body));
      digest.kind = 'json';
      return fit(digest);
    } catch {
      // No era JSON: se lee como una página.
    }
  }
  if (/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]{0,2000}?-->\s*)?<(?:\w+:)?(?:urlset|sitemapindex)\b/i.test(body.slice(0, 4000))) {
    digest.kind = 'xml';
    digest.sitemap = readSitemap(loadDocument(page.html, 'xml'));
    return fit(digest);
  }
  const $ = loadDocument(page.html, 'html');
  digest.title = clean($('title').first().text(), 300) || null;
  digest.jsonLd = readJsonLd($);
  $(NOISE).remove();
  digest.nextLink = readNext($, page.url);
  digest.links = readLinks($, page.url);
  digest.grids = findGrids($.root()[0] as unknown as Node)
    .map((g) => describeGrid($, g, page.url))
    .sort((a, b) => Number(b.hasPrice) - Number(a.hasPrice) || b.count - a.count)
    .slice(0, 5);
  digest.text = clean($('body').length > 0 ? $('body').text() : $.root().text(), 4000);
  return fit(digest);
}

/** Recorta por partes, de lo menos útil a lo más, hasta caber en el tope. */
function fit(digest: PageDigest): PageDigest {
  const big = () => Buffer.byteLength(JSON.stringify(digest)) > MAX_DIGEST_BYTES;
  const cuts: (() => void)[] = [
    () => (digest.text = digest.text.slice(0, 1000)),
    () => (digest.links = digest.links.slice(0, 20)),
    () => (digest.grids = digest.grids.slice(0, 2)),
    () => (digest.jsonLd.samples = digest.jsonLd.samples.slice(0, 1)),
    () => (digest.json = digest.json === null ? null : JSON.stringify(digest.json).slice(0, 4000)),
    () => (digest.jsonLd.samples = digest.jsonLd.samples.map((s) => JSON.stringify(s).slice(0, 4000))),
    () => (digest.text = ''),
    () => (digest.links = []),
    () => (digest.grids = []),
    () => { if (digest.sitemap) digest.sitemap.sample = []; },
  ];
  for (const cut of cuts) {
    if (!big()) break;
    cut();
    digest.truncated = true;
  }
  return digest;
}
