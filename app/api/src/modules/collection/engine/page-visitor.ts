import { setTimeout as delay } from 'node:timers/promises';
import type {
  PageResult,
  PageVisit,
  Recipe,
  RunDeps,
  RunError,
  StopReason,
} from '../recipe/recipe.types.js';
import { parseWebUrl, sameSite } from '../recipe/site-url.js';

const MAX_CONSECUTIVE_FAILURES = 5;
const MAX_ERRORS = 200;
const BLOCKED_STATUS = new Set([401, 403, 429]);
const CHALLENGE_TITLE =
  /^(just a moment|attention required|access denied|acceso denegado|captcha|robot check|are you a robot|un momento(…|\.\.\.|$)|verificando)/;
const CHALLENGE_MARK =
  /px-captcha|captcha-delivery\.com|cf-chl-|_Incapsula_Resource/;

// Búsqueda directa y acotada: una expresión regular sobre la página entera se
// vuelve cuadrática con «<title» repetido y bloquea el proceso.
function pageTitle(html: string): string {
  const head = html.slice(0, 64 * 1024).toLowerCase();
  const tag = head.indexOf('<title');
  const start = tag < 0 ? -1 : head.indexOf('>', tag);
  if (start < 0) return '';
  const text = head.slice(start + 1, start + 300);
  return text.split('<', 1)[0].trim();
}

/** ¿Es una comprobación antirrobots en vez de la página pedida? */
export function isChallengePage(html: string): boolean {
  return (
    CHALLENGE_TITLE.test(pageTitle(html)) ||
    (html.length < 10_000 && CHALLENGE_MARK.test(html))
  );
}

/** Corta la ejecución entera; lo recogido hasta ahí se conserva. */
export class StopRun extends Error {
  constructor(readonly reason: StopReason) {
    super(reason);
  }
}

/** Lee páginas aplicando sitio, espera, topes, bloqueos y cancelación. */
export class PageVisitor {
  readonly pages: PageVisit[] = [];
  readonly errors: RunError[] = [];
  /** Quedó algo sin leer: la ejecución no sirve para retirar ofertas. */
  incomplete = false;
  private failures = 0;
  private readonly deadline: number;

  constructor(
    private readonly recipe: Recipe,
    private readonly deps: RunDeps,
    readonly now: () => number,
  ) {
    this.deadline = now() + recipe.limits.maxMinutes * 60_000;
  }

  report(
    code: RunError['code'],
    message: string,
    url: string | null,
    incomplete = true,
  ) {
    if (this.errors.length < MAX_ERRORS)
      this.errors.push({ code, message, url });
    if (incomplete) this.incomplete = true;
  }

  /** `undefined` si la página no se pudo usar; `missingOk` calla un 404 (fin de la paginación). */
  async visit(
    url: string,
    categoryKey: string | null,
    missingOk = false,
  ): Promise<PageResult | undefined> {
    const target = parseWebUrl(url);
    if (!target || !sameSite(target, this.recipe.entryUrls[0])) {
      this.report('OFF_SITE', 'enlace fuera del sitio: no se visita', url);
      return undefined;
    }
    await this.waitTurn();
    const visit: PageVisit = {
      url: target.toString(),
      finalUrl: null,
      status: null,
      categoryKey,
    };
    this.pages.push(visit);
    let page: PageResult;
    try {
      page = await this.untilStopped(this.deps.reader.readPage(visit.url));
    } catch (err) {
      if (err instanceof StopRun) throw err;
      this.readFailed(err, visit.url);
      return undefined;
    }
    if (typeof page?.html !== 'string' || typeof page.url !== 'string') {
      this.report(
        'PARSE',
        'el lector devolvió una página no válida',
        visit.url,
      );
      return undefined;
    }
    visit.finalUrl = page.url;
    visit.status = page.status;
    return this.check(page, visit.url, missingOk) ? page : undefined;
  }

  private check(page: PageResult, url: string, missingOk: boolean): boolean {
    const final = parseWebUrl(page.url);
    if (!final || !sameSite(final, this.recipe.entryUrls[0])) {
      this.report(
        'OFF_SITE',
        'la página redirige fuera del sitio: se descarta',
        url,
      );
      return false;
    }
    const challenge = isChallengePage(page.html);
    if (BLOCKED_STATUS.has(page.status) || challenge) {
      this.report(
        'BLOCKED',
        `el sitio bloquea la lectura (${challenge ? 'comprobación antirrobots' : page.status})`,
        url,
      );
      throw new StopRun('BLOCKED');
    }
    if (page.status === 404 || page.status === 410) {
      if (!missingOk)
        this.report('HTTP', `la página no existe (${page.status})`, url, false);
      return false;
    }
    if (page.status < 200 || page.status >= 300) {
      this.report('HTTP', `la página respondió ${page.status}`, url);
      this.countFailure();
      return false;
    }
    this.failures = 0;
    return true;
  }

  private readFailed(err: unknown, url: string) {
    const error = err instanceof Error ? err : new Error(String(err));
    if (
      error.constructor.name === 'RobotsBlockedError' ||
      error.name === 'RobotsBlockedError'
    ) {
      this.report('ROBOTS', 'robots.txt no permite leer esta página', url);
      return;
    }
    this.report(
      'READ_FAILED',
      `no se pudo leer: ${error.message.slice(0, 200)}`,
      url,
    );
    this.countFailure();
  }

  private countFailure() {
    if (++this.failures >= MAX_CONSECUTIVE_FAILURES)
      throw new StopRun('SITE_DOWN');
  }

  private async waitTurn() {
    const { maxPages, delayMs } = this.recipe.limits;
    if (this.deps.signal?.aborted) throw new StopRun('ABORTED');
    if (this.pages.length >= maxPages) throw new StopRun('MAX_PAGES');
    const wait = this.pages.length > 0 ? delayMs : 0;
    if (this.now() + wait >= this.deadline) throw new StopRun('MAX_MINUTES');
    if (wait === 0) return;
    const sleep =
      this.deps.sleep ?? ((ms, signal) => delay(ms, undefined, { signal }));
    await this.untilStopped(sleep(wait, this.deps.signal));
  }

  // Ni una espera ni un lector colgado retrasan la cancelación o el tope de minutos.
  private untilStopped<T>(work: Promise<T>): Promise<T> {
    const { signal } = this.deps;
    return new Promise<T>((resolve, reject) => {
      const abort = () => reject(new StopRun('ABORTED'));
      const timer = setTimeout(
        () => reject(new StopRun('MAX_MINUTES')),
        Math.max(0, this.deadline - this.now()),
      );
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      work.then(resolve, reject).finally(() => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      });
    });
  }
}
