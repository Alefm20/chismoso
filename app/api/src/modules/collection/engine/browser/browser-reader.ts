import { setTimeout as delay } from 'node:timers/promises';
import type { PageReader, PageResult } from '../../recipe/recipe.types.js';
import { parseWebUrl, sameSite } from '../../recipe/site-url.js';
import { parseSitemap } from '../pagination.js';
import { createMaxunClient, type MaxunClient } from './maxun-client.js';

export interface BrowserReaderDeps {
  /** Lector seguro: aplica sitios vetados, robots.txt, IP privadas y topes. */
  reader: PageReader;
  /** Espera entre dos visitas al mismo sitio. */
  delayMs: number;
  /** ¿El HTML es una comprobación antirrobots? Nunca se pasa al navegador. */
  isChallenge: (html: string) => boolean;
  maxun?: MaxunClient;
  signal?: AbortSignal;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Lee páginas que necesitan JavaScript. Primero las pide el lector seguro: si
 * él no puede leerlas (vetada, robots.txt, bloqueo, error), Maxun no lo intenta.
 */
export function createBrowserReader(deps: BrowserReaderDeps): PageReader {
  const { reader, delayMs, isChallenge, signal } = deps;
  const maxun = deps.maxun ?? createMaxunClient();
  const sleep =
    deps.sleep ??
    ((ms: number, s?: AbortSignal) => delay(ms, undefined, { signal: s }));

  const isReadable = (page: PageResult) =>
    page.status >= 200 && page.status < 300 && !isChallenge(page.html);

  return {
    async readPage(url) {
      const checked = await reader.readPage(url);
      if (!isReadable(checked) || parseSitemap(checked.html)) return checked;

      await sleep(delayMs, signal);
      const { html, finalUrl } = await maxun.renderPage(checked.url, signal);
      if (finalUrl === null) return { ...checked, html };

      const final = parseWebUrl(finalUrl);
      if (!final || !sameSite(final, checked.url))
        throw new Error('el navegador acabó fuera del sitio: se descarta');
      if (final.toString() === checked.url) return { ...checked, html };

      // Un salto hecho con JavaScript pasa los mismos controles.
      await sleep(delayMs, signal);
      const landed = await reader.readPage(final.toString());
      return isReadable(landed) ? { ...landed, html } : landed;
    },
  };
}
