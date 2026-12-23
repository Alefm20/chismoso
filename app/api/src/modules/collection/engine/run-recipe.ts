import { load } from 'cheerio';
import { recipeSchema } from '../recipe/recipe.schema.js';
import type {
  CollectedItem,
  PageResult,
  Recipe,
  RunDeps,
  RunResult,
  StopReason,
} from '../recipe/recipe.types.js';
import { canonicalUrl, parseWebUrl, sameSite } from '../recipe/site-url.js';
import { buildItem, resolveLink } from './build-item.js';
import { cssValues, htmlUnits, pageUnit } from './extract-html.js';
import {
  jsonUnits,
  parseJson,
  type RawValue,
  type Unit,
  valuesAt,
} from './extract-json-api.js';
import { jsonLdUnits } from './extract-jsonld.js';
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
      if (!(err instanceof StopRun)) throw err;
      stopReason = err.reason;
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

  private async crawlListing(firstUrl: string, categoryKey: string | null) {
    const { pagination } = this.recipe;
    const visited = new Set<string>();
    const seen = new Set<string>();
    let url: string | undefined = firstUrl;
    for (let index = 0; url && !visited.has(url); index++) {
      visited.add(url);
      const mayBeLast = pagination.type === 'param' && index > 0;
      const page = await this.visitor.visit(url, categoryKey, mayBeLast);
      if (!page && !mayBeLast) this.visitor.incomplete = true;
      const listing = page && this.readListing(page);
      if (!page || !listing) return;
      if (listing.units.length === 0 && index === 0) {
        this.visitor.report(
          'NO_ITEMS',
          'el listado no contiene productos',
          page.url,
        );
      }
      const before = seen.size;
      for (const unit of listing.units)
        await this.collect(unit, page.url, categoryKey, seen);
      // Sin nada nuevo se acabó: hay sitios que repiten la última página sin fin.
      if (seen.size === before || pagination.type === 'none') return;

      if (pagination.type === 'param')
        url = nextParamUrl(firstUrl, pagination, index + 1);
      else {
        const next = nextLink(listing.next, page.url);
        if (next.error) this.visitor.report('PARSE', next.error, page.url);
        url = next.url;
      }
    }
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
    const $ = load(page.html);
    const next =
      pagination.type === 'next-link'
        ? cssValues($, $.root(), pagination.path, pagination.attr ?? 'href')
        : [];
    if (item.path) return { units: htmlUnits($, item.path), next };
    if (item.link?.from === 'json-ld') return { units: jsonLdUnits($), next };
    // Fichas sin contenedor: cada enlace encontrado es un producto.
    const links = cssValues(
      $,
      $.root(),
      item.link!.path,
      item.link!.attr ?? 'href',
    );
    return { units: links.map((link) => () => [link]), next };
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
    const link = resolveLink(
      unit({ ...source, attr }),
      pageUrl,
      this.recipe.entryUrls[0],
    );
    if ('problem' in link && link.problem === 'OFF_SITE') {
      this.visitor.report(
        'OFF_SITE',
        'el enlace del producto sale del sitio: no se usa',
        pageUrl,
        false,
      );
    }
    const itemUrl = 'url' in link ? link.url : undefined;
    if (!this.recipe.item.detail) {
      const id = this.keep(unit, { itemUrl, pageUrl, categoryKey });
      if (id) seen.add(id);
      return;
    }
    if (itemUrl) {
      seen.add(itemUrl);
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
    if (this.openedDetails.has(url)) {
      this.duplicates++;
      return;
    }
    this.openedDetails.add(url);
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
    this.keep(pageUnit(load(page.html), page.url), {
      itemUrl,
      pageUrl: page.url,
      categoryKey,
    });
  }

  /** Guarda el producto y devuelve su identificador. */
  private keep(
    unit: Unit,
    context: { itemUrl?: string; pageUrl: string; categoryKey: string | null },
  ) {
    const item = buildItem(this.recipe, unit, {
      ...context,
      capturedAt: new Date(this.now()).toISOString(),
    });
    if (item === 'NO_ID') {
      this.visitor.report(
        'NO_ID',
        'un producto no tiene sku ni enlace propio: se descarta',
        context.pageUrl,
      );
      return undefined;
    }
    if (item === 'EMPTY') {
      // Un sitemap mezcla productos con otras páginas; en un listado es un fallo.
      const expected = this.recipe.pagination.type !== 'sitemap';
      this.visitor.report(
        'NO_ITEMS',
        'no se encontró ningún campo del producto',
        context.pageUrl,
        expected,
      );
      return undefined;
    }
    if (this.items.has(item.externalId)) this.duplicates++;
    else this.items.set(item.externalId, item);
    return item.externalId;
  }

  /** En un sitemap, la categoría es la que tiene la ruta del producto dentro de la suya. */
  private categoryOf(url: URL): string | null {
    const match = this.recipe.categories.find((c) =>
      url.pathname.startsWith(new URL(c.url).pathname),
    );
    return match?.categoryKey ?? null;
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
      const sitemap = parseSitemap(page.html);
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
            false,
          );
        } else if (target.pathname.startsWith(pathPrefix)) {
          await this.openDetail(canonicalUrl(target), this.categoryOf(target));
        }
      }
    }
  }
}
