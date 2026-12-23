import { recipeSchema } from '../recipe/recipe.schema.js';
import type {
  CollectedItem,
  FieldName,
  PageReader,
  PageResult,
  Recipe,
  RunDeps,
  RunResult,
  StopReason,
} from '../recipe/recipe.types.js';
import {
  canonicalUrl,
  identityUrl,
  isInsidePath,
  parseWebUrl,
  sameSite,
} from '../recipe/site-url.js';
import { createBrowserReader } from './browser/browser-reader.js';
import { drawnErrorStatus } from './browser/drawn-page.js';
import {
  browserStatus,
  BrowserUnavailableError,
} from './browser/maxun-client.js';
import { buildItem, type Link, resolveLink } from './build-item.js';
import { Collected } from './collected.js';
import { cssValues, htmlUnits, loadHtml, pageUnit } from './extract-html.js';
import {
  jsonUnits,
  parseJson,
  type RawValue,
  type Unit,
  valuesAt,
} from './extract-json-api.js';
import { jsonLdPageUnit, jsonLdUnits } from './extract-jsonld.js';
import { isChallengePage, PageVisitor, StopRun } from './page-visitor.js';
import { nextLink, nextParamUrl, parseSitemap } from './pagination.js';

/**
 * Ejecuta una receta y devuelve lo recogido, también si se corta a mitad:
 * mira `stats.complete` antes de sacar conclusiones de lo que no aparece.
 * Solo lanza si la receta no es válida.
 */
export async function runRecipe(
  input: Recipe,
  deps: RunDeps,
): Promise<RunResult> {
  const recipe = recipeSchema.parse(input);
  const run = new RecipeRun(recipe, deps);
  return run.execute();
}

interface Listing {
  units: Unit[];
  next: RawValue[];
}

/** Lo que queda de un listado al soltar su documento. */
interface ListingSummary {
  pageUrl: string;
  count: number;
  /** Fichas por abrir. */
  details: string[];
  next: { url?: string; error?: string };
  /** `GONE`: la tienda contestó que no existe. `FAILED`: ya está anotado. */
  source: 'PAGE' | 'GONE' | 'FAILED';
}

interface Context {
  /** Ficha del producto, si es del sitio. */
  itemUrl?: string;
  /** Enlace que sí se conoce pero sale del sitio: solo para `skipped`. */
  offSiteUrl?: string;
  pageUrl: string;
  categoryKey: string | null;
}

const PROBLEMS = {
  BAD_SKU: ['BAD_SKU', 'el sku es ambiguo o no válido: se descarta'],
  NO_ID: ['NO_ID', 'un producto no tiene sku ni enlace propio: se descarta'],
  EMPTY: ['NO_ITEMS', 'no se encontró ningún campo del producto'],
} as const;

// Tope para leer los productos de una página: una página enorme no puede
// ocupar el proceso durante minutos.
const PAGE_BUDGET_MS = 5000;

class RecipeRun {
  private readonly now: () => number;
  private readonly visitor: PageVisitor;
  private readonly collected = new Collected();
  private readonly openedDetails = new Set<string>();
  /** Páginas en las que acabó alguna ficha: ¿era una ficha completa? */
  private readonly finals = new Map<string, boolean>();
  /** Listados y portadas: una ficha que redirige aquí ya no existe. */
  private readonly notDetails = new Set<string>();
  /** Categorías que faltan por terminar. */
  private pending: (string | null)[] = [];
  /** Se aborta al terminar: nada sigue leyendo después del resultado. */
  private readonly finished = new AbortController();
  private readonly signal: AbortSignal;

  constructor(
    private readonly recipe: Recipe,
    deps: RunDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.signal = deps.signal
      ? AbortSignal.any([deps.signal, this.finished.signal])
      : this.finished.signal;
    const reader =
      recipe.method === 'browser' ? this.browserReader(deps) : deps.reader;
    this.visitor = new PageVisitor(recipe, { ...deps, reader }, this.now);
    for (const { url } of [
      ...recipe.categories,
      ...recipe.entryUrls.map((url) => ({ url })),
    ])
      this.notDetails.add(identityUrl(new URL(url)));
  }

  async execute(): Promise<RunResult> {
    const startedAt = new Date(this.now()).toISOString();
    const starts = this.starts();
    this.pending = starts.map((start) => start.categoryKey);
    const keys = [...new Set(this.pending)];
    let stopReason: StopReason = 'COMPLETED';
    try {
      await this.crawl(starts);
    } catch (err) {
      this.visitor.scope = undefined;
      if (err instanceof StopRun) stopReason = err.reason;
      else this.visitor.report('PARSE', 'fallo inesperado del motor', null);
    } finally {
      this.finished.abort();
    }
    const { visitor, collected } = this;
    const { items, skipped } = collected;
    this.checkTotals(stopReason, items.length);
    return {
      items,
      pages: [...visitor.pages],
      errors: [...visitor.errors],
      skipped,
      stats: {
        startedAt,
        finishedAt: new Date(this.now()).toISOString(),
        stopReason,
        complete:
          stopReason === 'COMPLETED' &&
          !visitor.failedAll &&
          visitor.failedKeys.size === 0,
        categories: keys.map((categoryKey) => ({
          categoryKey,
          complete:
            !visitor.failedAll &&
            !visitor.failedKeys.has(categoryKey) &&
            !this.pending.includes(categoryKey) &&
            !collected.lostTooMany(categoryKey),
        })),
        pagesRead: visitor.pages.length,
        itemsFound: items.length,
        itemsWithErrors: items.filter((item) => item.errors.length > 0).length,
        duplicates: collected.duplicates,
      },
    };
  }

  private checkTotals(stopReason: StopReason, found: number) {
    const { minItems } = this.recipe.validation;
    this.visitor.scope = undefined;
    if (this.collected.lostTooMany())
      this.visitor.report(
        'TOO_MANY_SKIPPED',
        'más del 10 % de los productos se descartó o ya no existe',
        null,
      );
    if (found >= minItems) return;
    if (stopReason !== 'COMPLETED') return this.visitor.fail();
    this.visitor.report(
      'MIN_ITEMS',
      `se esperaban al menos ${minItems} productos y hay ${found}`,
      null,
    );
  }

  /** Listados que se recorren; con sitemap, las categorías posibles. */
  private starts(): { url: string; categoryKey: string | null }[] {
    const { pagination, categories, entryUrls } = this.recipe;
    const entry = { url: entryUrls[0], categoryKey: null };
    if (pagination.type === 'sitemap') return [...categories, entry];
    return categories.length > 0
      ? categories
      : entryUrls.map((url) => ({ url, categoryKey: null }));
  }

  private async crawl(starts: { url: string; categoryKey: string | null }[]) {
    const { method, pagination } = this.recipe;
    if (method === 'browser') await this.requireBrowser();
    if (pagination.type === 'sitemap') {
      await this.crawlSitemap(pagination.url, pagination.pathPrefix);
      this.pending = [];
      return;
    }
    for (const start of starts) {
      this.visitor.scope = start.categoryKey;
      await this.crawlListing(start.url, start.categoryKey);
      this.pending.shift();
    }
  }

  /** Se comprueba antes de visitar la tienda. */
  private async requireBrowser() {
    if (this.signal.aborted) throw new StopRun('ABORTED');
    const status = await this.visitor.untilStopped(
      browserStatus({}, this.signal),
    );
    if (status === 'CONECTADO') return;
    this.visitor.report(
      'UNAVAILABLE',
      status === 'SIN_CONFIGURAR'
        ? 'método navegador no disponible: faltan MAXUN_API_URL y MAXUN_API_KEY o no son válidas'
        : 'método navegador no disponible: Maxun no responde o rechaza la clave',
      null,
    );
    throw new StopRun('UNAVAILABLE');
  }

  /** Si Maxun falla se corta: no es un problema de la tienda. */
  private browserReader(deps: RunDeps): PageReader {
    const browser = createBrowserReader({
      ...deps,
      delayMs: this.recipe.limits.delayMs,
      signal: this.signal,
      isChallenge: isChallengePage,
      errorStatus: (html) => drawnErrorStatus(html, this.recipe),
    });
    return {
      readPage: async (url) => {
        try {
          return await browser.readPage(url);
        } catch (err) {
          // Ya entregado, el resultado no cambia.
          if (!(err instanceof BrowserUnavailableError) || this.signal.aborted)
            throw err;
          this.visitor.report('UNAVAILABLE', err.message, url);
          throw new StopRun('UNAVAILABLE');
        }
      },
    };
  }

  /** Un fallo al interpretar una página se anota y no pierde lo anterior. */
  private attempt<T>(
    url: string,
    work: () => T,
    incomplete = true,
  ): T | undefined {
    try {
      return work();
    } catch {
      this.visitor.report(
        'PARSE',
        'no se pudo interpretar la página',
        url,
        incomplete,
      );
      return undefined;
    }
  }

  private async crawlListing(firstUrl: string, categoryKey: string | null) {
    const { method, pagination } = this.recipe;
    const browser = method === 'browser';
    const visited = new Set<string>();
    const seen = new Set<string>();
    let idle = 0; // páginas seguidas sin nada nuevo
    let emptyUrl: string | undefined;
    let url: string | undefined = firstUrl;
    for (let index = 0; url && !visited.has(url); index++) {
      const current: string = url;
      visited.add(current);
      const mayBeLast = pagination.type === 'param' && index > 0;
      const before = seen.size;
      const listing = await this.openListing(
        current,
        categoryKey,
        mayBeLast ? this.endStatus(seen.size > 0) : undefined,
        seen,
      );
      if (!listing) return;

      if (listing.count === 0) {
        if (mayBeLast && browser && listing.source === 'PAGE')
          this.reportUnconfirmedEnd(current);
        else if (mayBeLast) emptyUrl = current;
        else this.reportEmptyListing(current);
      } else if (emptyUrl) {
        // Había productos después: aquella página vacía era una avería.
        this.reportEmptyListing(emptyUrl);
        emptyUrl = undefined;
      }
      for (const detail of listing.details)
        await this.openDetail(detail, categoryKey);
      idle = seen.size > before ? 0 : idle + 1;
      // Solo repetidos: puede ser el final o que Maxun entregara la página
      // anterior. Un 404 posterior no demuestra que esta se leyera bien.
      if (browser && mayBeLast && listing.count > 0 && idle > 0)
        this.reportUnconfirmedEnd(current);

      if (pagination.type === 'param') {
        // Se lee una más tras la primera sin novedades: final o avería.
        if (idle >= 2) return;
        url = nextParamUrl(firstUrl, pagination, index + 1);
      } else {
        const { next, pageUrl } = listing;
        if (next.error) this.visitor.report('PARSE', next.error, pageUrl);
        url = next.url;
        // La falta del enlace puede ser solo que aún no se había dibujado.
        const linked = pagination.type === 'next-link';
        if (browser && linked && !next.error && (!url || visited.has(url)))
          this.reportUnconfirmedEnd(pageUrl);
      }
    }
  }

  /**
   * Lee un listado y devuelve solo datos sueltos, para no retener el documento
   * mientras se abren sus fichas. `endStatus` solo se pasa si la página puede
   * no existir por ser el final. `undefined`: no se puede seguir.
   */
  private async openListing(
    url: string,
    categoryKey: string | null,
    endStatus: number[] | undefined,
    seen: Set<string>,
  ): Promise<ListingSummary | undefined> {
    const page = await this.visitor.visit(url, categoryKey, endStatus);
    if (!page) {
      const status = this.visitor.pages.at(-1)?.status;
      const gone = !!status && !!endStatus?.includes(status);
      const source = gone ? 'GONE' : 'FAILED';
      if (endStatus)
        return { pageUrl: url, count: 0, details: [], next: {}, source };
      this.visitor.fail();
      return undefined;
    }
    this.notDetails.add(identityUrl(new URL(page.url)));
    const listing = this.attempt(page.url, () => this.readListing(page));
    if (!listing) return undefined;
    const details: string[] = [];
    const deadline = this.now() + PAGE_BUDGET_MS;
    for (const unit of listing.units) {
      if (this.now() > deadline) {
        this.visitor.report(
          'PARSE',
          'leer los productos de la página tarda demasiado: se corta',
          page.url,
        );
        break;
      }
      const detail = this.collect(unit, page.url, categoryKey, seen);
      if (detail) details.push(detail);
    }
    return {
      pageUrl: page.url,
      count: listing.units.length,
      details,
      next: nextLink(listing.next, page.url),
      source: 'PAGE',
    };
  }

  /** Respuestas que solo dicen que no hay más páginas. */
  private endStatus(foundAny: boolean): number[] {
    const badRequest = this.recipe.method === 'json-api' && foundAny;
    return badRequest ? [400, 404, 410] : [404, 410];
  }

  private reportEmptyListing(url: string) {
    this.visitor.report('NO_ITEMS', 'el listado no contiene productos', url);
  }

  /**
   * Con navegador no se distingue «no hay más» de «no llegó a dibujarse»: solo
   * un 404 o 410 de la tienda confirma el final.
   */
  private reportUnconfirmedEnd(url: string) {
    this.visitor.report(
      'UNCONFIRMED_END',
      'con navegador, esta página no confirma que el listado haya terminado',
      url,
    );
  }

  /** `undefined` si el contenido no tiene la forma que espera la receta. */
  private readListing(page: PageResult): Listing | undefined {
    const { method, item, pagination } = this.recipe;
    if (method === 'json-api') {
      try {
        const root = parseJson(page.html);
        const units = jsonUnits(root, item.path!);
        if (units)
          return {
            units,
            next:
              pagination.type === 'next-link'
                ? valuesAt(root, pagination.path)
                : [],
          };
        this.visitor.report(
          'PARSE',
          `no hay una lista en «${item.path}»`,
          page.url,
        );
      } catch {
        this.visitor.report('PARSE', 'la respuesta no es JSON', page.url);
      }
      return undefined;
    }
    const $ = loadHtml(page.html);
    const next =
      pagination.type === 'next-link'
        ? cssValues($, $.root(), pagination.path, pagination.attr ?? 'href')
        : [];
    if (item.path) return { units: htmlUnits($, item.path), next };
    if (item.link?.from === 'json-ld') {
      const { units, broken } = jsonLdUnits($);
      if (broken) this.reportBrokenProduct(page.url, true);
      return { units, next };
    }
    // Fichas sin contenedor: cada enlace encontrado es un producto.
    const links = cssValues(
      $,
      $.root(),
      item.link!.path,
      item.link!.attr ?? 'href',
    );
    return { units: links.map((link) => () => [link]), next };
  }

  private reportBrokenProduct(url: string, incomplete: boolean) {
    this.visitor.report(
      'PARSE',
      'un bloque Product de JSON-LD está roto',
      url,
      incomplete,
    );
  }

  /** Lee un producto del listado o devuelve la ficha que hay que abrir. */
  private collect(
    unit: Unit,
    pageUrl: string,
    categoryKey: string | null,
    seen: Set<string>,
  ): string | undefined {
    const source = this.recipe.item.link!;
    const attr = source.from === 'css' ? (source.attr ?? 'href') : undefined;
    const link: Link | undefined = this.attempt(pageUrl, () =>
      resolveLink(unit({ ...source, attr }), pageUrl, this.recipe.entryUrls[0]),
    );
    if (!link) return undefined;
    const itemUrl = 'url' in link ? link.url : undefined;
    const offSiteUrl = 'offSiteUrl' in link ? link.offSiteUrl : undefined;
    const known = itemUrl ?? offSiteUrl;
    if (known) seen.add(identityUrl(new URL(known)));
    const { detail } = this.recipe.item;
    if ('problem' in link && link.problem === 'OFF_SITE') {
      this.visitor.report(
        'OFF_SITE',
        'el enlace del producto sale del sitio: no se usa',
        pageUrl,
        detail && !offSiteUrl,
      );
      if (detail && offSiteUrl)
        this.collected.skip({
          url: offSiteUrl,
          categoryKey,
          reason: 'OFF_SITE',
        });
    } else if (detail && !itemUrl) {
      this.visitor.report(
        'NO_ID',
        'un producto del listado no tiene un enlace claro',
        pageUrl,
      );
    }
    if (detail) return itemUrl;
    const context = { itemUrl, offSiteUrl, pageUrl, categoryKey };
    const item = this.read(unit, context);
    if (item) {
      this.store(item, itemUrl);
      seen.add(item.externalId);
    }
    return undefined;
  }

  private async openDetail(url: string, categoryKey: string | null) {
    const identity = identityUrl(new URL(url));
    if (this.openedDetails.has(identity)) {
      this.collected.duplicates++;
      return;
    }
    this.openedDetails.add(identity);
    const page = await this.visitor.visit(url, categoryKey);
    if (!page) {
      const status = this.visitor.pages.at(-1)?.status;
      const reason = this.visitor.lastCode;
      if (reason === 'HTTP' && (status === 404 || status === 410))
        this.collected.markGone(url, categoryKey);
      else this.collected.skip({ url, categoryKey, reason });
      return;
    }
    const itemUrl = canonicalUrl(new URL(page.url));
    const final = identityUrl(new URL(itemUrl));
    const moved = final !== identity;
    if (!moved) {
      const item = this.readDetailItem(page, itemUrl, categoryKey, false);
      this.finals.set(final, this.isComplete(item));
      if (item) this.store(item, itemUrl);
      return;
    }
    // Tras una redirección puede ser cualquier página: se exige una ficha
    // completa, que se guarda una vez aunque lleguen a ella varias direcciones.
    if (!this.finals.has(final)) {
      const canBeDetail =
        new URL(final).pathname !== '/' && !this.notDetails.has(final);
      const item = canBeDetail
        ? this.readDetailItem(page, itemUrl, categoryKey, true)
        : undefined;
      const valid = this.isComplete(item);
      this.finals.set(final, valid);
      if (item && valid) {
        this.openedDetails.add(final);
        this.store(item, itemUrl);
      }
    }
    if (this.finals.get(final)) this.collected.skipAlias(url, categoryKey);
    else this.rejectRedirect(url, categoryKey);
  }

  private isComplete(item: CollectedItem | undefined): boolean {
    return !!item && this.missing(item).length === 0;
  }

  private missing(item: CollectedItem): FieldName[] {
    const { required } = this.recipe.validation;
    return required.filter((field) => item[field] === null);
  }

  /**
   * Con navegador, sin un campo obligatorio no se sabe si es el producto o una
   * página sin dibujar o bloqueada. Un agotado sin precio cae aquí a propósito.
   */
  private isHalfDrawn(item: CollectedItem): boolean {
    return this.recipe.method === 'browser' && !this.isComplete(item);
  }

  /** `moved`: si no sirve, lo que se descarta es la dirección pedida. */
  private readDetailItem(
    page: PageResult,
    itemUrl: string,
    categoryKey: string | null,
    moved: boolean,
  ): CollectedItem | undefined {
    const unit = this.attempt(page.url, () => this.readDetail(page), false);
    if (unit)
      return this.read(
        unit,
        { itemUrl, pageUrl: page.url, categoryKey },
        !moved,
      );
    const reason = this.visitor.lastCode;
    if (!moved) this.collected.skip({ url: itemUrl, categoryKey, reason });
    return undefined;
  }

  private rejectRedirect(url: string, categoryKey: string | null) {
    this.visitor.report(
      'REDIRECT',
      'la ficha lleva a una página que no es la suya: se descarta',
      url,
    );
    this.collected.skip({ url, categoryKey, reason: 'REDIRECT' });
  }

  private readDetail(page: PageResult): Unit | undefined {
    const $ = loadHtml(page.html);
    const sources = Object.values(this.recipe.fields);
    if (!sources.some((source) => source?.from === 'json-ld'))
      return pageUnit($);
    const product = jsonLdPageUnit($, page.url);
    if ('unit' in product) return pageUnit($, product.unit);
    if (product.problem === 'BROKEN') this.reportBrokenProduct(page.url, false);
    else
      this.visitor.report(
        'URL_MISMATCH',
        'la ficha describe el producto de otra URL: se descarta',
        page.url,
        false,
      );
    return undefined;
  }

  /** Lee el producto; si no se puede, lo anota y lo pasa a `skipped`. */
  private read(
    unit: Unit,
    context: Context,
    skip = true,
  ): CollectedItem | undefined {
    const { pageUrl, categoryKey } = context;
    const url = context.itemUrl ?? context.offSiteUrl;
    // Sin saber qué producto es, no se puede proteger: ejecución incompleta.
    const incomplete = !url;
    const item = this.attempt(
      pageUrl,
      () =>
        buildItem(this.recipe, unit, {
          itemUrl: context.itemUrl,
          pageUrl,
          categoryKey,
          capturedAt: new Date(this.now()).toISOString(),
        }),
      incomplete,
    );
    const product = typeof item === 'string' ? undefined : item;
    if (product && !this.isHalfDrawn(product)) return product;
    if (product) {
      this.visitor.report(
        'INCOMPLETE_ITEM',
        `con navegador no se guarda un producto sin sus campos obligatorios (${this.missing(product).join(', ')})`,
        url ?? pageUrl,
        incomplete,
      );
    } else if (typeof item === 'string') {
      const [code, message] = PROBLEMS[item];
      this.visitor.report(code, message, url ?? pageUrl, incomplete);
    }
    const reason = context.itemUrl ? this.visitor.lastCode : 'OFF_SITE';
    // Con el sku se reconoce la oferta aunque se guardara con otra dirección.
    const known = product?.identifiedBy === 'sku' && {
      externalId: product.externalId,
    };
    if (url && skip)
      this.collected.skip({ url, ...known, categoryKey, reason });
    return undefined;
  }

  private store(item: CollectedItem, itemUrl?: string) {
    const result = this.collected.add(item, itemUrl);
    if (result === 'OK') return;
    this.visitor.report(
      'ID_CONFLICT',
      `«${item.externalId.slice(0, 120)}» aparece con datos distintos: se descarta`,
      item.sourceUrl,
      result === 'UNKNOWN_URL',
    );
  }

  /** En un sitemap, la categoría más concreta cuya ruta contiene al producto. */
  private categoryOf(url: URL): string | null {
    const inside = this.recipe.categories
      .map((c) => ({ key: c.categoryKey, path: new URL(c.url).pathname }))
      .filter((c) => isInsidePath(url.pathname, c.path))
      .sort((a, b) => b.path.length - a.path.length);
    return inside[0]?.key ?? null;
  }

  private async crawlSitemap(rootUrl: string, pathPrefix = '/') {
    const pending = [rootUrl];
    const visited = new Set<string>();
    for (let url = pending.shift(); url; url = pending.shift()) {
      if (visited.has(url)) continue;
      visited.add(url);
      const page = await this.visitor.visit(url, null);
      if (!page) {
        this.visitor.fail();
        continue;
      }
      const sitemap = this.attempt(page.url, () => parseSitemap(page.html));
      if (!sitemap) {
        this.visitor.report('PARSE', 'el contenido no es un sitemap', page.url);
        continue;
      }
      pending.push(...sitemap.sitemaps);
      for (const loc of sitemap.pages) {
        const target = parseWebUrl(loc, page.url);
        if (target && !target.pathname.startsWith(pathPrefix)) continue;
        if (!target || !sameSite(target, this.recipe.entryUrls[0])) {
          this.visitor.report(
            'OFF_SITE',
            'el sitemap enlaza fuera del sitio: no se visita',
            loc.slice(0, 300),
            !target,
          );
          if (target)
            this.collected.skip({
              url: target.toString(),
              categoryKey: null,
              reason: 'OFF_SITE',
            });
          continue;
        }
        this.visitor.scope = this.categoryOf(target);
        await this.openDetail(canonicalUrl(target), this.visitor.scope);
        this.visitor.scope = undefined;
      }
    }
  }
}
