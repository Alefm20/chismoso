import { setTimeout as delay } from 'node:timers/promises';
import type { PageReader, PageResult } from '../../recipe/recipe.types.js';
import { parseWebUrl, sameSite } from '../../recipe/site-url.js';
import { parseSitemap } from '../pagination.js';
import {
  BrowserPageError,
  createMaxunClient,
  type MaxunClient,
} from './maxun-client.js';

export interface BrowserReaderDeps {
  /** Lector seguro: aplica sitios vetados, robots.txt, IP privadas y topes. */
  reader: PageReader;
  /** Espera entre dos visitas al mismo sitio. */
  delayMs: number;
  /** ¿El HTML es una comprobación antirrobots? Nunca se pasa al navegador. */
  isChallenge: (html: string) => boolean;
  /** Estado 403, 429 o 5xx si lo dibujado es una página de error. */
  errorStatus: (html: string) => number | undefined;
  maxun?: MaxunClient;
  signal?: AbortSignal;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Lee páginas que necesitan JavaScript. Primero las pide el lector seguro: si
 * él no puede leerlas (vetada, robots.txt, bloqueo, error), Maxun no lo intenta.
 */
export function createBrowserReader(deps: BrowserReaderDeps): PageReader {
  const { reader, delayMs, isChallenge, errorStatus, signal } = deps;
  const maxun = deps.maxun ?? createMaxunClient();
  const sleep =
    deps.sleep ??
    ((ms: number, s?: AbortSignal) => delay(ms, undefined, { signal: s }));

  /** Tras la espera puede que ya no haga falta: no se visita a nadie más. */
  const waitTurn = async () => {
    await sleep(delayMs, signal);
    signal?.throwIfAborted();
  };
  const isOk = (page: PageResult) => page.status >= 200 && page.status < 300;
  const isBlocked = (page: PageResult) =>
    [401, 403, 429].includes(page.status) || isChallenge(page.html);

  return {
    async readPage(url) {
      const checked = await reader.readPage(url);
      if (!isOk(checked) || isBlocked(checked) || parseSitemap(checked.html))
        return checked;

      await waitTurn();
      const { html, finalUrl } = await maxun.renderPage(checked.url, signal);
      // Un bloqueo o un error dibujados se dicen tal cual, sin más visitas.
      if (isChallenge(html)) return { ...checked, html };
      const status = errorStatus(html);
      if (status) return { ...checked, html, status };
      if (finalUrl === null) return { ...checked, html };

      const final = parseWebUrl(finalUrl);
      if (!final || !sameSite(final, checked.url))
        throw new BrowserPageError(
          'el navegador acabó fuera del sitio: se descarta',
        );
      if (final.toString() === checked.url) return { ...checked, html };

      // Un salto hecho con JavaScript pasa los mismos controles.
      await waitTurn();
      const landed = await reader.readPage(final.toString());
      if (isBlocked(landed)) return landed;
      // Su estado no es el de la página pedida: un 404 aquí no la da por
      // retirada ni significa que el listado haya terminado.
      if (!isOk(landed))
        throw new BrowserPageError(
          `el navegador acabó en una página que no se puede leer (${landed.status})`,
        );
      return { ...landed, html };
    },
  };
}
