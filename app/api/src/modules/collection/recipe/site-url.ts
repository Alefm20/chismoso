// Parámetros que solo identifican la visita, nunca el producto.
const TRACKING_PARAM =
  /^(utm_.+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|igshid|srsltid|mc_cid|mc_eid|_ga|_gl|phpsessid|jsessionid|sessionid|oscsid)$/i;

/** URL http(s) sin credenciales ni fragmento; `undefined` si no lo es. */
export function parseWebUrl(value: string, base?: string): URL | undefined {
  const url = URL.parse(value.trim(), base);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:'))
    return undefined;
  if (url.username || url.password) return undefined;
  url.hash = '';
  return url;
}

/** Host con puerto, sin «www.»: un subdominio distinto es otro sitio. */
export function siteKey(url: URL): string {
  return url.host.toLowerCase().replace(/^www\./, '');
}

export function sameSite(url: URL, siteUrl: string): boolean {
  const site = parseWebUrl(siteUrl);
  return site !== undefined && siteKey(url) === siteKey(site);
}

/** Misma página → mismo texto: sin seguimiento y con los parámetros ordenados. */
export function canonicalUrl(url: URL): string {
  const clean = new URL(url);
  clean.hash = '';
  const names = Array.from(clean.searchParams.keys());
  for (const name of names) {
    if (TRACKING_PARAM.test(name)) clean.searchParams.delete(name);
  }
  clean.searchParams.sort();
  return clean.toString();
}

/**
 * Identidad de una ficha: además, igual con http o https, con o sin «www.» y
 * con o sin barra final. Sirve para comparar, no para pedir la página.
 */
export function identityUrl(url: URL): string {
  const key = new URL(canonicalUrl(url));
  key.protocol = 'https:';
  key.host = siteKey(key);
  if (key.pathname.length > 1) key.pathname = key.pathname.replace(/\/$/, '');
  return key.toString();
}

/** ¿`path` está dentro de `parent`, por segmentos completos? */
export function isInsidePath(path: string, parent: string): boolean {
  const base = parent.endsWith('/') ? parent.slice(0, -1) : parent;
  return path === base || path.startsWith(`${base}/`);
}
