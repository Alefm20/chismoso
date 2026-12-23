import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { createRequire } from 'node:module';
import type { Robot } from 'robots-parser';
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici';

// robots-parser es CommonJS (`module.exports = fn`) pero sus tipos declaran
// `export default`; se carga con require para no depender del interop.
const robotsParser = createRequire(import.meta.url)('robots-parser') as (url: string, txt: string) => Robot;

// RULE-008 (DECIDED): solo páginas públicas, respetando robots.txt, con espera
// por sitio, User-Agent identificado (el de la app, sin datos personales), sin
// zonas con login ni formularios, y nunca en dominios cuyos términos prohíben
// la lectura automática.
export const READER_USER_AGENT = 'Chismoso/0.1 (public page reader)';
const DEFAULT_MIN_INTERVAL_MS = 1500;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PAGE_BYTES = 5_000_000;
const MAX_ROBOTS_BYTES = 1_000_000;
// Texto que se lee: HTML, JSON y XML (APIs y sitemaps). Nada de imágenes, PDF ni binarios.
const PAGE_ACCEPT = 'text/html,application/xhtml+xml,application/json,application/*+json,application/xml,text/xml,application/*+xml';
const READABLE_TYPE = /^(?:text\/(?:html|xml)|application\/(?:json|xml|[\w.-]+\+(?:json|xml)))$/;
const MAX_REDIRECTS = 3;
const ROBOTS_CACHE_TTL_MS = 60 * 60 * 1000;

// Lista de denegación (configurable aquí): dominios cuyos términos prohíben
// la lectura automática. `labels` deniega cualquier host con esa etiqueta (google.es,
// maps.google.com, es.indeed.com…); `suffixes` deniega el dominio y sus subdominios.
// Revolico: la persona decidió no leerlo por Internet hasta tener permiso; sus anuncios
// solo entran por Excel, que no pasa por aquí.
export const READER_DENYLIST = {
  labels: ['google', 'glassdoor', 'indeed', 'revolico'],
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
  if (labels.some((l) => READER_DENYLIST.labels.includes(l))) return true;
  return READER_DENYLIST.suffixes.some((s) => host === s || host.endsWith(`.${s}`));
}

// Regla para los prompts con web: WebSearch y WebFetch no pasan por este lector.
export function deniedSitesRule(): string {
  const { suffixes, labels } = READER_DENYLIST;
  return `Nunca abras ni uses LinkedIn ni los demás sitios cuyos términos prohíben la lectura automática, tampoco con WebFetch: ${suffixes.join(', ')}, ni ningún dominio de ${labels.join(', ')}. Si salen en una búsqueda, sáltalos.`;
}

// SSRF: loopback, privadas, link-local (incl. metadata 169.254.169.254), CGNAT,
// "esta red", multicast/reservadas y sus equivalentes IPv6. BlockList compara por
// bytes: da igual cómo esté escrita la dirección. Van en dos listas porque un IPv4
// normal coincidiría con la regla de las mapeadas (::ffff:0:0/96).
const LOCAL_V4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24], // protocolos IETF
  ['192.0.2.0', 24], // documentación
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3], // multicast y reservadas
] as const)
  LOCAL_V4.addSubnet(net, prefix, 'ipv4');

const LOCAL_V6 = new BlockList();
for (const [net, prefix] of [
  ['::', 96], // ::, ::1 y compatibles con IPv4
  ['::ffff:0:0', 96], // IPv4 mapeadas
  ['64:ff9b::', 32], // NAT64 (incluye 64:ff9b::/96 y 64:ff9b:1::/48)
  ['2001:db8::', 32], // documentación
  ['2002::', 16], // 6to4
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  LOCAL_V6.addSubnet(net, prefix, 'ipv6');

export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').replace(/%.*$/, ''); // sin corchetes ni zona
  const family = isIP(ip);
  if (family === 4) return LOCAL_V4.check(ip, 'ipv4');
  if (family === 6) return LOCAL_V6.check(ip, 'ipv6');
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

export interface SafeReaderDeps {
  // Recibe `dispatcher` en el init: el fetch real lo usa para validar la IP
  // al conectar; los tests pueden inyectar uno falso.
  fetchImpl?: (url: string, init: RequestInit & { dispatcher?: Dispatcher }) => Promise<Response>;
  lookup?: HostLookup;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  minIntervalMs?: number;
}

export interface SafePage {
  /** URL final, tras las redirecciones dentro del mismo sitio. */
  url: string;
  status: number;
  /** Cuerpo de texto (HTML, JSON o XML). Vacío si el sitio respondió con error y otro tipo de contenido. */
  html: string;
}

// Lee una sola página pública. El contenido es dato, nunca instrucción (RULE-009).
// Lanza RobotsBlockedError si robots.txt lo prohíbe.
export interface SafeReader {
  readPage(url: string): Promise<SafePage>;
}

export class RobotsBlockedError extends Error {
  constructor(readonly url: string) {
    super(`bloqueada por robots.txt: ${url}`);
  }
}

// Charset: el de Content-Type; si no, <meta charset> / http-equiv en los
// primeros bytes; si no se reconoce, utf-8.
function decodeBody(bytes: Buffer, contentType: string) {
  let charset = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1];
  if (!charset) {
    const head = bytes.subarray(0, 4096).toString('latin1');
    charset = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1];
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

export function createSafeReader(deps: SafeReaderDeps = {}): SafeReader {
  const lookup: HostLookup = deps.lookup ?? ((host: string) => dnsLookup(host, { all: true }));
  const dispatcher = createSafeDispatcher(lookup);
  const fetchImpl =
    deps.fetchImpl ??
    ((url: string, init: RequestInit & { dispatcher?: Dispatcher }) =>
      undiciFetch(url, init as never) as unknown as Promise<Response>);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  const minInterval = deps.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const lastRequestAt = new Map<string, number>();
  // robots.txt cacheado por origen durante la vida del lector: conviene
  // reutilizar una sola instancia (también comparte la espera por sitio).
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

  async function readCapped(res: Response, maxBytes: number) {
    if (!res.body) return '';
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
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
          headers: { 'User-Agent': READER_USER_AGENT, Accept: accept },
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
        const robots = robotsParser(robotsUrl.toString(), await readCapped(res, MAX_ROBOTS_BYTES));
        isAllowed = (u) => robots.isAllowed(u, READER_USER_AGENT) !== false;
      }
    } catch (err) {
      const msg = (err as Error).message;
      if (/denegado|privad|http\/https/.test(msg)) throw err;
      isAllowed = () => false;
    }
    robotsCache.set(key, { at: now(), isAllowed });
    return isAllowed;
  }

  async function fetchPage(url: URL): Promise<SafePage> {
    const { res, url: finalUrl } = await get(url, PAGE_ACCEPT, true);
    const type = res.headers.get('content-type') ?? '';
    const readable = READABLE_TYPE.test(type.split(/[;,]/)[0].trim().toLowerCase());
    if (res.ok && !readable) throw new Error(`${finalUrl} no es HTML, JSON ni XML (${type || 'sin content-type'})`);
    if (!readable) await res.body?.cancel();
    return { url: finalUrl.toString(), status: res.status, html: readable ? await readCapped(res, MAX_PAGE_BYTES) : '' };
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
      return fetchPage(url);
    },
  };
}
