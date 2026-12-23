import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { load, type CheerioAPI } from 'cheerio';
import { createRequire } from 'node:module';
import type { Robot } from 'robots-parser';
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici';
import { normalizeTechnologies } from '../../../companies/companies.schemas.js';
import { OSM_USER_AGENT } from './osm.js';
import { detectAtsBoards, type AtsBoard } from '../ats.js';

// robots-parser es CommonJS (`module.exports = fn`) pero sus tipos declaran
// `export default`; se carga con require para no depender del interop.
const robotsParser = createRequire(import.meta.url)('robots-parser') as (url: string, txt: string) => Robot;

// RULE-008 (DECIDED): solo páginas públicas, respetando robots.txt, con rate
// limit por dominio, User-Agent identificado (el de la app, sin datos
// personales), sin zonas con login ni formularios, y nunca en dominios cuyos
// términos prohíben el scraping. CON-009: solo se lanza a petición de la
// persona (POST /companies/:id/enrich), nunca programado.
export const SCRAPER_USER_AGENT = OSM_USER_AGENT;
export const SCRAPER_MAX_PAGES = 5;
const DEFAULT_MIN_INTERVAL_MS = 1500;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 1_000_000;
const MAX_REDIRECTS = 3;
const ROBOTS_CACHE_TTL_MS = 60 * 60 * 1000;

// Lista de denegación (configurable aquí): dominios cuyos términos prohíben
// el scraping. `labels` deniega cualquier host con esa etiqueta (google.es,
// maps.google.com, es.indeed.com…); `suffixes` deniega el dominio y sus subdominios.
export const SCRAPER_DENYLIST = {
  labels: ['google', 'glassdoor', 'indeed'],
  suffixes: [
    'linkedin.com',
    'facebook.com',
    'fb.com',
    'instagram.com',
    'x.com',
    'twitter.com',
    'tiktok.com',
    'youtube.com',
    'infojobs.net',
    'goo.gl',
  ],
};

export function isDeniedHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const labels = host.split('.');
  if (labels.some((l) => SCRAPER_DENYLIST.labels.includes(l))) return true;
  return SCRAPER_DENYLIST.suffixes.some((s) => host === s || host.endsWith(`.${s}`));
}

// SSRF: loopback, privadas, link-local (incl. metadata 169.254.169.254),
// CGNAT, "esta red", multicast/reservadas y sus equivalentes IPv6.
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (isIP(ip) === 6) {
    return (
      ip === '::' ||
      ip === '::1' ||
      /^f[cd]/.test(ip) ||
      /^fe[89ab]/.test(ip) ||
      ip.startsWith('ff') ||
      ip.startsWith('64:ff9b:') ||
      ip.startsWith('2001:db8:')
    );
  }
  return true; // no es una IP válida: no se arriesga
}

export type HostLookup = (hostname: string) => Promise<{ address: string; family: number }[]>;

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | { address: string; family: number }[],
  family?: number,
) => void;

// SSRF / DNS rebinding: la IP se valida en el momento de conectar (lookup del
// socket), no con una resolución previa cacheada. Si alguna IP resuelta es
// privada/local se rechaza; si no, se conecta a la IP ya validada.
export function createSafeLookup(lookup: HostLookup) {
  return (hostname: string, options: { all?: boolean } | number | undefined, callback: LookupCallback) => {
    lookup(hostname)
      .then((addresses) => {
        if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
          throw new Error(`host que resuelve a IP privada/local rechazado: ${hostname}`);
        }
        if (typeof options === 'object' && options?.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      })
      .catch((err: NodeJS.ErrnoException) => callback(err));
  };
}

export function createSafeDispatcher(lookup: HostLookup): Dispatcher {
  return new Agent({ connect: { lookup: createSafeLookup(lookup) as never } });
}

// Emails de ejemplo/plantilla o de proveedores técnicos (no son contactos).
const PLACEHOLDER_EMAIL_LOCALS = new Set([
  'tu', 'tuemail', 'tucorreo', 'email', 'correo', 'usuario', 'user', 'nombre', 'name',
  'your', 'youremail', 'yourname', 'example', 'ejemplo', 'test', 'demo', 'someone', 'john.doe', 'johndoe',
]);
const PLACEHOLDER_EMAIL_DOMAINS = [
  'example.com', 'example.org', 'example.net', 'correo.com', 'email.com', 'domain.com', 'dominio.com',
  'tudominio.com', 'tudominio.es', 'yourdomain.com', 'test.com', 'sentry.io', 'wixpress.com', 'sentry-next.wixpress.com',
];

export function isPlaceholderEmail(email: string) {
  const [local, domain = ''] = email.toLowerCase().split('@');
  if (PLACEHOLDER_EMAIL_LOCALS.has(local)) return true;
  if (/^[0-9a-f]{16,}$/.test(local)) return true; // ids de Sentry/Wix
  return PLACEHOLDER_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

export interface FoundValue {
  value: string;
  sourceUrl: string;
}

export interface CareersPage {
  url: string;
  excerpt: string;
}

export interface ScrapeResult {
  pagesVisited: string[];
  blockedByRobots: string[];
  errors: string[];
  description?: string;
  technologies: string[];
  emails: FoundValue[];
  phones: FoundValue[];
  linkedinUrl?: string;
  careers: CareersPage[];
  industry?: string;
  // Tableros de empleo en Greenhouse/Lever/Ashby enlazados desde la web (no
  // se visitan: su API pública se lee con el conector ATS).
  atsBoards: AtsBoard[];
}

export interface WebScraperDeps {
  // Recibe `dispatcher` en el init: el fetch real lo usa para validar la IP
  // al conectar; los tests pueden inyectar uno falso.
  fetchImpl?: (url: string, init: RequestInit & { dispatcher?: Dispatcher }) => Promise<Response>;
  lookup?: HostLookup;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  minIntervalMs?: number;
  // Nombres del catálogo de tecnologías (DEC-036) a buscar en el texto.
  catalog?: string[];
}

export interface WebScraper {
  scrape(website: string): Promise<ScrapeResult>;
}

// Lectura de una sola página pública con las mismas garantías que el scraper
// (robots.txt, rate limit, SSRF, denylist, límites de tamaño). La usa la
// investigación de ofertas (B3a, DEC-106). Lanza RobotsBlockedError si robots.txt lo prohíbe.
export interface PageReader extends WebScraper {
  readPage(url: string): Promise<{ url: string; html: string }>;
}

// Firmas típicas en el HTML (no en el texto visible). Solo se guardan
// tecnologías del catálogo DEC-036: cada firma indica a qué entradas del
// catálogo equivale (los CMS PHP -> PHP, Gatsby -> React…) y solo se añaden
// si esa entrada existe en el catálogo cargado. Lo que no tiene equivalente
// (Shopify, Wix, Squarespace, Webflow, Google Analytics, HubSpot…) no se
// detecta: no se guarda en `technologies`.
const HTML_SIGNATURES: { catalog: string[]; pattern: RegExp }[] = [
  { catalog: ['PHP'], pattern: /wp-content\/|wp-includes\/|<meta[^>]+generator[^>]+wordpress/i }, // WordPress
  { catalog: ['PHP'], pattern: /woocommerce/i }, // WooCommerce
  { catalog: ['PHP'], pattern: /\/sites\/default\/files\/|<meta[^>]+generator[^>]+drupal/i }, // Drupal
  { catalog: ['PHP'], pattern: /<meta[^>]+generator[^>]+joomla/i }, // Joomla
  { catalog: ['PHP'], pattern: /prestashop/i }, // PrestaShop
  { catalog: ['PHP'], pattern: /mage\/cookies|magento/i }, // Magento
  { catalog: ['Next.js', 'React'], pattern: /\/_next\/static\/|__NEXT_DATA__/ },
  { catalog: ['Nuxt', 'Vue'], pattern: /\/_nuxt\/|__NUXT__/ },
  { catalog: ['React'], pattern: /___gatsby/ }, // Gatsby
  { catalog: ['React'], pattern: /data-reactroot|react(\.production)?(\.min)?\.js/i },
  { catalog: ['Vue'], pattern: /data-v-[0-9a-f]{6,}|vue(\.runtime)?(\.global)?(\.prod)?(\.min)?\.js/i },
  { catalog: ['Angular'], pattern: /ng-version=|ng-app=/i },
  { catalog: ['Svelte'], pattern: /class="[^"]*svelte-[a-z0-9]+/i },
  { catalog: ['jQuery'], pattern: /jquery(-\d[\d.]*)?(\.min)?\.js/i },
  { catalog: ['Bootstrap'], pattern: /bootstrap(\.bundle)?(\.min)?\.(css|js)/i },
  { catalog: ['Tailwind CSS'], pattern: /tailwind(css)?/i },
];

// Inferencia de sector muy conservadora (solo si la web lo dice claramente).
const INDUSTRY_HINTS: { industry: string; pattern: RegExp }[] = [
  { industry: 'Desarrollo de software', pattern: /desarrollo (de )?(software|aplicaciones|web)|software development|agencia (web|digital)|consultor[ií]a (tecnol[oó]gica|it)/i },
  { industry: 'Marketing digital', pattern: /marketing digital|agencia de marketing|digital marketing/i },
  { industry: 'Comercio electrónico', pattern: /tienda online|e-?commerce/i },
  { industry: 'Hostelería', pattern: /restaurante|cafeter[ií]a|\bhotel\b/i },
];

type LinkCategory = 'careers' | 'contact' | 'about' | 'services';
const LINK_CATEGORIES: { key: LinkCategory; pattern: RegExp }[] = [
  { key: 'careers', pattern: /careers?|jobs?|empleo|trabaja|unete|join|vacantes|ofertas|talento|treballa/ },
  { key: 'contact', pattern: /contact/ },
  { key: 'about', pattern: /about|nosotros|quienes|qui-som|empresa|sobre|equipo|team/ },
  { key: 'services', pattern: /servicios|services|que-hacemos|soluciones|serveis/ },
];

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const NOT_EMAIL_TLD = /\.(png|jpe?g|gif|svg|webp|css|js)$/i;

export class RobotsBlockedError extends Error {
  constructor(readonly url: string) {
    super(`bloqueada por robots.txt: ${url}`);
  }
}

export function isLinkedinHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host === 'linkedin.com' || host.endsWith('.linkedin.com');
}

// Charset: el de Content-Type; si no, <meta charset> / http-equiv en los
// primeros bytes; si no se reconoce, utf-8.
function decodeBody(bytes: Buffer, contentType: string) {
  let charset = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1];
  if (!charset) {
    const head = bytes.subarray(0, 4096).toString('latin1');
    charset =
      /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function siteKey(hostname: string) {
  return hostname.toLowerCase().replace(/^www\./, '');
}

function stripAccents(v: string) {
  return v.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function escapeRegExp(v: string) {
  return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createWebScraper(deps: WebScraperDeps = {}): PageReader {
  const lookup: HostLookup = deps.lookup ?? ((host: string) => dnsLookup(host, { all: true }));
  const dispatcher = createSafeDispatcher(lookup);
  const fetchImpl =
    deps.fetchImpl ??
    ((url: string, init: RequestInit & { dispatcher?: Dispatcher }) =>
      undiciFetch(url, init as never) as unknown as Promise<Response>);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  const minInterval = deps.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const fullCatalog = deps.catalog ?? [];
  const catalogByKey = new Map(fullCatalog.map((n) => [n.toLowerCase(), n]));
  // En el texto visible solo se buscan nombres de 3+ caracteres (evita "Go", "C#"…).
  const catalog = fullCatalog.filter((n) => n.trim().length >= 3);
  const lastRequestAt = new Map<string, number>();
  // robots.txt cacheado por origen durante la vida del scraper (el servicio
  // de enriquecimiento reutiliza una sola instancia).
  const robotsCache = new Map<string, { at: number; isAllowed: (url: string) => boolean }>();

  // La comprobación de DNS no se hace aquí: la hace el dispatcher en cada
  // conexión (createSafeLookup), así no hay ventana de DNS rebinding.
  function assertSafeUrl(url: URL) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`solo se admiten URLs http/https (${url.protocol})`);
    }
    if (url.username || url.password) throw new Error('URL con credenciales no permitida');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isDeniedHost(host)) throw new Error(`dominio denegado por sus términos de uso: ${host}`);
    if (isIP(host) && isPrivateAddress(host)) throw new Error(`host con IP privada/local rechazado: ${host}`);
  }

  async function throttle(host: string) {
    const key = siteKey(host);
    const last = lastRequestAt.get(key);
    if (last !== undefined) {
      const wait = minInterval - (now() - last);
      if (wait > 0) await sleep(wait);
    }
    lastRequestAt.set(key, now());
  }

  async function readCapped(res: Response) {
    if (!res.body) return '';
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new Error('respuesta demasiado grande');
      }
      chunks.push(value);
    }
    return decodeBody(Buffer.concat(chunks), res.headers.get('content-type') ?? '');
  }

  // GET sin seguir redirecciones automáticamente: cada salto se valida
  // (mismo sitio, SSRF) antes de pedirlo.
  // Con `checkRobots`, cada salto se comprueba contra el robots.txt de su
  // propio origen (p. ej. tras redirigir de acme.com a www.acme.com).
  async function get(start: URL, accept: string, checkRobots = false) {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      assertSafeUrl(url);
      if (checkRobots && !(await robotsFor(url))(url.toString())) throw new RobotsBlockedError(url.toString());
      await throttle(url.hostname);
      let res: Response;
      try {
        res = await fetchImpl(url.toString(), {
          redirect: 'manual',
          headers: { 'User-Agent': SCRAPER_USER_AGENT, Accept: accept },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          dispatcher,
        });
      } catch (err) {
        // undici envuelve el error del lookup en "fetch failed"; se expone la causa.
        const cause = (err as { cause?: unknown }).cause;
        throw cause instanceof Error ? cause : err;
      }
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) throw new Error(`redirección sin destino en ${url}`);
        const next = new URL(location, url);
        if (siteKey(next.hostname) !== siteKey(start.hostname)) {
          throw new Error(`redirección a otro dominio ignorada: ${url} -> ${next.host}`);
        }
        url = next;
        continue;
      }
      return { res, url };
    }
    throw new Error(`demasiadas redirecciones desde ${start}`);
  }

  async function robotsFor(origin: URL) {
    const key = origin.origin;
    const cached = robotsCache.get(key);
    if (cached && now() - cached.at < ROBOTS_CACHE_TTL_MS) return cached.isAllowed;
    const robotsUrl = new URL('/robots.txt', origin);
    let isAllowed: (url: string) => boolean;
    try {
      const { res } = await get(robotsUrl, 'text/plain');
      if (res.status >= 400 && res.status < 500) {
        isAllowed = () => true; // sin robots.txt: todo permitido
      } else if (!res.ok) {
        isAllowed = () => false; // robots inaccesible (5xx): no se arriesga
      } else {
        const robots = robotsParser(robotsUrl.toString(), await readCapped(res));
        isAllowed = (u) => robots.isAllowed(u, SCRAPER_USER_AGENT) !== false;
      }
    } catch (err) {
      const msg = (err as Error).message;
      if (/denegado|privad|http\/https/.test(msg)) throw err;
      isAllowed = () => false;
    }
    robotsCache.set(key, { at: now(), isAllowed });
    return isAllowed;
  }

  async function fetchPage(url: URL) {
    const { res, url: finalUrl } = await get(url, 'text/html,application/xhtml+xml', true);
    if (!res.ok) throw new Error(`${finalUrl} respondió ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (!/text\/html|application\/xhtml\+xml/i.test(type)) {
      throw new Error(`${finalUrl} no es HTML (${type || 'sin content-type'})`);
    }
    return { html: await readCapped(res), url: finalUrl };
  }

  return {
    async readPage(target: string) {
      let url: URL;
      try {
        url = new URL(target);
      } catch {
        throw new Error(`URL no válida: ${target}`);
      }
      url.hash = '';
      const page = await fetchPage(url);
      return { url: page.url.toString(), html: page.html };
    },
    async scrape(website: string) {
      let home: URL;
      try {
        home = new URL(website);
      } catch {
        throw new Error(`URL no válida: ${website}`);
      }
      home.hash = '';
      assertSafeUrl(home);
      const companySite = siteKey(home.hostname);

      const result: ScrapeResult = {
        pagesVisited: [],
        blockedByRobots: [],
        errors: [],
        technologies: [],
        emails: [],
        phones: [],
        careers: [],
        atsBoards: [],
      };
      // Se pide ya el robots.txt del origen inicial: si el host es privado o
      // está denegado, el scrape falla entero (no solo una página).
      await robotsFor(home);
      const technologies: string[] = [];
      const emails = new Map<string, string>();
      const phones = new Map<string, string>();
      let homeText = '';

      const visit = async (url: URL, category?: LinkCategory) => {
        try {
          const page = await fetchPage(url);
          const pageUrl = page.url.toString();
          result.pagesVisited.push(pageUrl);
          const $ = load(page.html);
          extract($, page.html, pageUrl, { technologies, emails, phones, result, category, companySite });
          return { $, url: page.url };
        } catch (err) {
          if (err instanceof RobotsBlockedError) {
            result.blockedByRobots.push(err.url);
            return undefined;
          }
          const msg = (err as Error).message;
          result.errors.push(msg);
          return undefined;
        }
      };

      const homePage = await visit(home);
      if (homePage) {
        const { $ } = homePage;
        result.description =
          meta($, 'description') ??
          meta($, 'og:description') ??
          $('p')
            .toArray()
            .map((p) => $(p).text().replace(/\s+/g, ' ').trim())
            .find((t) => t.length >= 40)
            ?.slice(0, 1000);
        homeText = `${$('title').text()} ${result.description ?? ''}`;

        const chosen = new Map<LinkCategory, URL>();
        $('a[href]').each((_, a) => {
          const href = $(a).attr('href') ?? '';
          let link: URL;
          try {
            link = new URL(href, homePage.url);
          } catch {
            return;
          }
          if (link.protocol !== 'http:' && link.protocol !== 'https:') return;
          if (siteKey(link.hostname) !== siteKey(homePage.url.hostname)) return;
          link.hash = '';
          link.search = '';
          if (link.pathname === '/' || link.toString() === homePage.url.toString()) return;
          const haystack = stripAccents(`${link.pathname} ${$(a).text()}`);
          if (/login|signin|acceso|cuenta|account|carrito|cart|wp-admin/.test(haystack)) return;
          const cat = LINK_CATEGORIES.find((c) => c.pattern.test(haystack))?.key;
          if (cat && !chosen.has(cat)) chosen.set(cat, link);
        });
        for (const { key } of LINK_CATEGORIES) {
          const link = chosen.get(key);
          if (!link || result.pagesVisited.length >= SCRAPER_MAX_PAGES) continue;
          await visit(link, key);
        }
      }

      result.technologies = normalizeTechnologies(technologies);
      result.emails = [...emails].map(([value, sourceUrl]) => ({ value, sourceUrl }));
      result.phones = [...phones].map(([value, sourceUrl]) => ({ value, sourceUrl }));
      const industryText = stripAccents(`${homeText}`);
      result.industry = INDUSTRY_HINTS.find((h) => h.pattern.test(industryText))?.industry;
      return result;
    },
  };

  function extract(
    $: CheerioAPI,
    rawHtml: string,
    pageUrl: string,
    acc: {
      technologies: string[];
      emails: Map<string, string>;
      phones: Map<string, string>;
      result: ScrapeResult;
      category?: LinkCategory;
      companySite: string;
    },
  ) {
    const atsLinks = $('a[href]')
      .toArray()
      .map((a) => {
        try {
          return new URL($(a).attr('href') ?? '', pageUrl).toString();
        } catch {
          return '';
        }
      });
    for (const board of detectAtsBoards(atsLinks)) {
      if (!acc.result.atsBoards.some((b) => b.provider === board.provider && b.token === board.token)) {
        acc.result.atsBoards.push(board);
      }
    }
    for (const sig of HTML_SIGNATURES) {
      if (!sig.pattern.test(rawHtml)) continue;
      for (const name of sig.catalog) {
        const known = catalogByKey.get(name.toLowerCase());
        if (known) acc.technologies.push(known);
      }
    }

    $('script, style, noscript, template').remove();
    // Separa el texto de elementos contiguos ("<p>TypeScript.</p><a>hola@…")
    // para no fundir palabras al extraer emails o tecnologías.
    $('body *').each((_, el) => {
      $(el).prepend(' ').append(' ');
    });
    const visible = $('body').text().replace(/\s+/g, ' ').trim();
    for (const name of catalog) {
      if (new RegExp(`(?<![a-zA-Z0-9])${escapeRegExp(name)}(?![a-zA-Z0-9])`, 'i').test(visible)) {
        acc.technologies.push(name);
      }
    }

    const addEmail = (raw: string) => {
      const value = raw.trim().toLowerCase();
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(value) || NOT_EMAIL_TLD.test(value)) return;
      // Solo emails del propio sitio de la empresa, y nunca de ejemplo.
      if (siteKey(value.split('@')[1]) !== acc.companySite || isPlaceholderEmail(value)) return;
      if (!acc.emails.has(value)) acc.emails.set(value, pageUrl);
    };
    $('a[href^="mailto:"]').each((_, a) => {
      addEmail(decodeURIComponent(($(a).attr('href') ?? '').slice(7).split('?')[0]));
    });
    for (const m of visible.match(EMAIL_RE) ?? []) addEmail(m);

    $('a[href^="tel:"]').each((_, a) => {
      const value = decodeURIComponent(($(a).attr('href') ?? '').slice(4)).trim();
      if (/^\+?[\d\s().-]{6,25}$/.test(value) && !acc.phones.has(value)) acc.phones.set(value, pageUrl);
    });

    if (!acc.result.linkedinUrl) {
      $('a[href*="linkedin.com/company/"]').each((_, a) => {
        if (acc.result.linkedinUrl) return;
        try {
          const u = new URL($(a).attr('href') ?? '');
          if ((u.protocol === 'https:' || u.protocol === 'http:') && isLinkedinHost(u.hostname) && u.pathname.startsWith('/company/')) {
            acc.result.linkedinUrl = `https://${u.hostname}${u.pathname}`.replace(/\/$/, '');
          }
        } catch {
          /* enlace roto */
        }
      });
    }

    if (acc.category === 'careers') {
      const heading = $('h1').first().text().replace(/\s+/g, ' ').trim();
      const excerpt = [heading, visible.replace(heading, '').trim()].filter(Boolean).join(' — ').slice(0, 500);
      acc.result.careers.push({ url: pageUrl, excerpt: excerpt || 'Página de empleo' });
    }
  }
}

function meta($: CheerioAPI, name: string) {
  const v = $(`meta[name="${name}"], meta[property="${name}"]`).first().attr('content')?.trim();
  return v ? v.slice(0, 1000) : undefined;
}

export interface CompanyFillable {
  description: string | null;
  industry: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  technologies: string[];
}

// Solo rellena campos vacíos (no machaca datos manuales); las tecnologías se
// unen a las existentes y se normalizan (se conserva la grafía ya guardada).
export function planCompanyPatch(company: CompanyFillable, scrape: ScrapeResult) {
  const patch: Partial<CompanyFillable> = {};
  if (!company.description && scrape.description) patch.description = scrape.description;
  if (!company.industry && scrape.industry) patch.industry = scrape.industry;
  if (!company.phone && scrape.phones[0]) patch.phone = scrape.phones[0].value;
  if (!company.linkedinUrl && scrape.linkedinUrl) patch.linkedinUrl = scrape.linkedinUrl;
  const technologies = normalizeTechnologies([...company.technologies, ...scrape.technologies]);
  if (technologies.length > company.technologies.length) patch.technologies = technologies;
  return patch;
}
