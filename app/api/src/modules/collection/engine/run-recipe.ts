import { recipeSchema } from '../recipe/recipe.schema.js';
import type {
  CollectedItem,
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
import { buildItem, resolveLink } from './build-item.js';
import { cssValues, htmlUnits, loadHtml, pageUnit } from './extract-html.js';
import {
  jsonUnits,
  parseJson,
  type RawValue,
  type Unit,
  valuesAt,
} from './extract-json-api.js';
import { jsonLdPageUnit, jsonLdUnits } from './extract-jsonld.js';
import { PageVisitor, StopRun } from './page-visitor.js';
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

class RecipeRun {
  private readonly now: () => number;
  private readonly visitor: PageVisitor;
  private readonly items = new Map<string, CollectedItem>();
  private readonly identities = new Map<string, string | undefined>();
  private readonly conflicts = new Set<string>();
  private readonly openedDetails = new Set<string>();
  private duplicates = 0;

  constructor(
    private readonly recipe: Recipe,
    deps: RunDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.visitor = new PageVisitor(recipe, deps, this.now);
  }

  async execute(): Promise<RunResult> {
    const startedAt = new Date(this.now()).toISOString();
    let stopReason: StopReason = 'COMPLETED';
    try {
      await this.crawl();
    } catch (err) {
      if (err instanceof StopRun) stopReason = err.reason;
      else this.visitor.report('PARSE', 'fallo inesperado del motor', null);
    }
    const items = [...this.items.values()];
    const { minItems } = this.recipe.validation;
    if (stopReason === 'COMPLETED' && items.length < minItems) {
      this.visitor.report(
        'MIN_ITEMS',
        `se esperaban al menos ${minItems} productos y hay ${items.length}`,
        null,
      );
    }
    return {
      items,
      pages: this.visitor.pages,
      errors: this.visitor.errors,
      stats: {
        startedAt,
        finishedAt: new Date(this.now()).toISOString(),
        stopReason,
        complete: stopReason === 'COMPLETED' && !this.visitor.incomplete,
        pagesRead: this.visitor.pages.length,
        itemsFound: items.length,
        itemsWithErrors: items.filter((item) => item.errors.length > 0).length,
        duplicates: this.duplicates,
      },
    };
  }

  private async crawl() {
    const { method, pagination, categories, entryUrls } = this.recipe;
    if (method === 'browser') {
      this.visitor.report(
        'UNAVAILABLE',
        'método navegador no disponible todavía',
        null,
      );
      throw new StopRun('UNAVAILABLE');
    }
    if (pagination.type === 'sitemap')
      return this.crawlSitemap(pagination.url, pagination.pathPrefix);
    const starts =
      categories.length > 0
        ? categories
        : entryUrls.map((url) => ({ url, categoryKey: null }));
    for (const start of starts)
      await this.crawlListing(start.url, start.categoryKey);
  }

  /** Un fallo al interpretar una página se anota y no pierde lo anterior. */
  private attempt<T>(url: string, work: () => T): T | undefined {
    try {
      return work();
    } catch {
      this.visitor.report('PARSE', 'no se pudo interpretar la página', url);
      return undefined;
    }
  }

  private async crawlListing(firstUrl: string, categoryKey: string | null) {
    const { pagination } = this.recipe;
    const visited = new Set<string>();
    const seen = new Set<string>();
    let idle = 0; // páginas seguidas sin nada nuevo
    let emptyUrl: string | undefined;
    let url: string | undefined = firstUrl;
    for (let index = 0; url && !visited.has(url); index++) {
      const current: string = url;
      visited.add(current);
      const mayBeLast = pagination.type === 'param' && index > 0;
      const page = await this.visitor.visit(current, categoryKey, mayBeLast);
      if (!page && !mayBeLast) {
        this.visitor.incomplete = true;
        return;
      }
      const listing = page
        ? this.attempt(page.url, () => this.readListing(page))
        : { units: [], next: [] };
      if (!listing) return;

      if (listing.units.length === 0) {
        if (mayBeLast) emptyUrl = current;
        else this.reportEmptyListing(current);
      } else if (emptyUrl) {
        // Había productos después: aquella página vacía era una avería.
        this.reportEmptyListing(emptyUrl);
        emptyUrl = undefined;
      }
      const before = seen.size;
      const pageUrl = page?.url ?? current;
      for (const unit of listing.units)
        await this.collect(unit, pageUrl, categoryKey, seen);
      idle = seen.size > before ? 0 : idle + 1;

      if (pagination.type === 'param') {
        // Se lee una más tras la primera sin novedades: final o avería.
        if (idle >= 2) return;
        url = nextParamUrl(firstUrl, pagination, index + 1);
      } else {
        const next = nextLink(listing.next, pageUrl);
        if (next.error) this.visitor.report('PARSE', next.error, pageUrl);
        url = next.url;
      }
    }
  }

  private reportEmptyListing(url: string) {
    this.visitor.report('NO_ITEMS', 'el listado no contiene productos', url);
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
      if (broken) this.reportBrokenProduct(page.url);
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

  private reportBrokenProduct(url: string) {
    this.visitor.report('PARSE', 'un bloque Product de JSON-LD está roto', url);
  }

  /** Un producto del listado: se lee ahí mismo o se abre su ficha. */
  private async collect(
    unit: Unit,
    pageUrl: string,
    categoryKey: string | null,
    seen: Set<string>,
  ) {
    const source = this.recipe.item.link!;
    const attr = source.from === 'css' ? (source.attr ?? 'href') : undefined;
    const link = this.attempt(pageUrl, () =>
      resolveLink(unit({ ...source, attr }), pageUrl, this.recipe.entryUrls[0]),
    );
    if (!link) return;
    if ('problem' in link && link.problem === 'OFF_SITE') {
      this.visitor.report(
        'OFF_SITE',
        'el enlace del producto sale del sitio: no se usa',
        pageUrl,
        this.recipe.item.detail,
      );
    }
    const itemUrl = 'url' in link ? link.url : undefined;
    if (!this.recipe.item.detail) {
      const id = this.keep(unit, { itemUrl, pageUrl, categoryKey });
      if (id) seen.add(id);
      return;
    }
    if (itemUrl) {
      seen.add(identityUrl(new URL(itemUrl)));
      await this.openDetail(itemUrl, categoryKey);
    } else if ('problem' in link && link.problem !== 'OFF_SITE') {
      this.visitor.report(
        'NO_ID',
        'un producto del listado no tiene un enlace claro',
        pageUrl,
      );
    }
  }

  private async openDetail(url: string, categoryKey: string | null) {
    const identity = identityUrl(new URL(url));
    if (this.openedDetails.has(identity)) {
      this.duplicates++;
      return;
    }
    this.openedDetails.add(identity);
    const page = await this.visitor.visit(url, categoryKey);
    if (!page) return;
    const itemUrl = canonicalUrl(new URL(page.url));
    if (new URL(itemUrl).pathname === '/' && new URL(url).pathname !== '/') {
      this.visitor.report(
        'HTTP',
        'la ficha redirige a la portada: ya no existe',
        url,
        false,
      );
      return;
    }
    const unit = this.attempt(page.url, () => this.readDetail(page));
    if (unit) this.keep(unit, { itemUrl, pageUrl: page.url, categoryKey });
  }

  private readDetail(page: PageResult): Unit | undefined {
    const $ = loadHtml(page.html);
    const sources = Object.values(this.recipe.fields);
    if (!sources.some((source) => source?.from === 'json-ld'))
      return pageUnit($);
    const product = jsonLdPageUnit($, page.url);
    if ('unit' in product) return pageUnit($, product.unit);
    if (product.problem === 'BROKEN') this.reportBrokenProduct(page.url);
    else
      this.visitor.report(
        'URL_MISMATCH',
        'la ficha describe el producto de otra URL: se descarta',
        page.url,
      );
    return undefined;
  }

  /** Guarda el producto y devuelve su identificador. */
  private keep(
    unit: Unit,
    context: { itemUrl?: string; pageUrl: string; categoryKey: string | null },
  ) {
    const item = this.attempt(context.pageUrl, () =>
      buildItem(this.recipe, unit, {
        ...context,
        capturedAt: new Date(this.now()).toISOString(),
      }),
    );
    if (!item) return undefined;
    if (item === 'BAD_SKU') {
      this.visitor.report(
        'BAD_SKU',
        'el sku de un producto es ambiguo o no válido: se descarta',
        context.itemUrl ?? context.pageUrl,
      );
      return undefined;
    }
    if (item === 'NO_ID') {
      this.visitor.report(
        'NO_ID',
        'un producto no tiene sku ni enlace propio: se descarta',
        context.pageUrl,
      );
      return undefined;
    }
    if (item === 'EMPTY') {
      this.visitor.report(
        'NO_ITEMS',
        'no se encontró ningún campo del producto',
        context.pageUrl,
      );
      return undefined;
    }
    this.store(item, context.itemUrl);
    return item.externalId;
  }

  /** Dos lecturas distintas con el mismo identificador: ninguna es de fiar. */
  private store(item: CollectedItem, itemUrl?: string) {
    const id = item.externalId;
    const identity = itemUrl && identityUrl(new URL(itemUrl));
    const previous = this.items.get(id);
    if (this.conflicts.has(id)) return;
    if (!previous) {
      this.items.set(id, item);
      this.identities.set(id, identity);
      return;
    }
    this.duplicates++;
    if (
      previous.price === item.price &&
      previous.currency === item.currency &&
      this.identities.get(id) === identity
    )
      return;
    this.conflicts.add(id);
    this.items.delete(id);
    this.visitor.report(
      'ID_CONFLICT',
      `«${id.slice(0, 120)}» aparece con precio o URL distintos: se descarta`,
      item.sourceUrl,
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
        this.visitor.incomplete = true;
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
        if (!target || !sameSite(target, this.recipe.entryUrls[0])) {
          this.visitor.report(
            'OFF_SITE',
            'el sitemap enlaza fuera del sitio: no se visita',
            loc.slice(0, 300),
          );
        } else if (target.pathname.startsWith(pathPrefix)) {
          await this.openDetail(canonicalUrl(target), this.categoryOf(target));
        }
      }
    }
  }
}
