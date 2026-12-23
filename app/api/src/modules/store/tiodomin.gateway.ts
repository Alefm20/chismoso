import type {
  StoreCatalogReading,
  StoreGateway,
  StoreIssue,
  StoreIssueCode,
  StoreItem,
  StoreItemKind,
  StoreProductDetail,
  StoreReadOptions,
  StoreWarning,
} from './store.gateway.js';
import { StoreReadError, type TioDominClient } from './tiodomin.client.js';
import { readQuantity } from './tiodomin.money.js';
import { PriceReader, type RawPrice } from './tiodomin.prices.js';
import {
  type AccountProduct,
  accountProductSchema,
  type ComboCard,
  type Detail,
  listItemSchema,
  type ListItem,
} from './tiodomin.schemas.js';

const MAX_PAGES = 200;
const MAX_DETAILS = 500;
const MAX_DURATION_MS = 30 * 60 * 1000;
const MAX_FAILURES_IN_A_ROW = 3;
/** Con esto no tiene sentido pedir nada más. */
const STOPS_ALL: StoreIssueCode[] = [
  'CANCELLED',
  'TIME_LIMIT',
  'RATE_LIMITED',
  'NETWORK',
];

export interface TioDominGatewayOptions {
  /** Moneda base de la tienda. */
  currency: string;
  maxPages?: number;
  /** Fichas que se piden, como mucho, para completar la lista. */
  maxDetails?: number;
  maxDurationMs?: number;
  /** Reloj en milisegundos; por defecto, uno que nunca retrocede. */
  now?: () => number;
}

type Stage = StoreIssue['stage'];
type Page = Awaited<ReturnType<TioDominClient['listProducts']>>;
interface DetailCard {
  slug: string;
  detail: Detail;
}

export function createTioDominGateway(
  client: TioDominClient,
  options: TioDominGatewayOptions,
): StoreGateway {
  return {
    readCatalog: ({ signal } = {}) =>
      new CatalogRead(client, options, signal).execute(),

    async readProduct(slug: string, { signal }: StoreReadOptions = {}) {
      try {
        return describeDetail({
          slug,
          detail: await client.showProduct(slug, signal),
        });
      } catch (error) {
        if (codeOf(error) === 'NOT_FOUND') return null;
        throw error;
      }
    },

    readBrands: ({ signal } = {}) => client.listBrands(signal),
    readCategories: ({ signal } = {}) => client.listDepartments(signal),
  };
}

/** Una lectura del catálogo: acumula lo leído y los motivos de lo que falta. */
class CatalogRead {
  private readonly issues: StoreIssue[] = [];
  private readonly listed = new Map<string, ListItem>();
  private readonly inventory = new Map<string, AccountProduct>();
  private readonly details: DetailCard[] = [];
  private readonly hidden: string[] = [];
  private readonly now: () => number;
  private readonly deadline: number;
  private stoppedBy: StoreIssueCode | null = null;

  constructor(
    private readonly client: TioDominClient,
    private readonly options: TioDominGatewayOptions,
    private readonly signal?: AbortSignal,
  ) {
    this.now = options.now ?? (() => performance.now());
    this.deadline = this.now() + (options.maxDurationMs ?? MAX_DURATION_MS);
  }

  async execute(): Promise<StoreCatalogReading> {
    const listRead = await this.readList();
    // Sin llegar al final de la lista, casi todos los slugs «faltarían».
    const slugs = listRead ? await this.readSlugs() : [];
    const inventoryRead =
      this.client.hasAccount && (await this.readInventory());
    await this.readMissing(slugs);

    const items = this.items();
    const unreadable = items.filter((item) =>
      item.warnings.some((w) => w === 'STOCK_INVALID' || w === 'SOLD_INVALID'),
    );
    if (unreadable.length > 0)
      this.addIssue(
        'inventory',
        'INVALID_ITEM',
        `${unreadable.length} productos con existencias o vendidos ilegibles`,
      );
    const failed = (inventory: boolean) =>
      this.issues.some((i) => (i.stage === 'inventory') === inventory);
    if (!failed(false) && (items.length === 0 || slugs.length === 0))
      this.addIssue(
        slugs.length === 0 ? 'slugs' : 'list',
        'EMPTY_CATALOG',
        'la tienda no enseña ningún producto',
      );
    return {
      catalog: failed(false) ? 'PARTIAL' : 'COMPLETE',
      inventory: !this.client.hasAccount
        ? 'NOT_CONFIGURED'
        : inventoryRead && !failed(true)
          ? 'COMPLETE'
          : 'PARTIAL',
      issues: this.issues,
      items,
      hiddenSlugs: this.hidden,
    };
  }

  /** La lista pública: productos y combos mezclados. */
  private readList(): Promise<boolean> {
    return this.readPages(
      'list',
      (page) => this.client.listProducts(page, this.signal),
      this.listed,
      (raw) => {
        const { data } = listItemSchema.safeParse(raw);
        return data && [externalId(data), data];
      },
    );
  }

  private async readSlugs(): Promise<string[]> {
    const read = await this.attempt('slugs', 'lista de slugs', () =>
      this.client.listSlugs(this.signal),
    );
    if (!read) return [];
    if (read.invalid > 0)
      this.addIssue(
        'slugs',
        'INVALID_ITEM',
        `${read.invalid} enlaces que no son de categoría ni de un producto que se pueda pedir`,
      );
    // Los combos no salen en esta lista; todos los productos, sí.
    const known = new Set<string | null>(read.slugs);
    const unknown = [...this.listed.values()].filter(
      (item) => item.kind === 'product' && !known.has(item.slug),
    );
    if (unknown.length > 0)
      this.addIssue(
        'slugs',
        'COUNT_MISMATCH',
        `${unknown.length} productos de la lista no están entre los slugs`,
      );
    return read.slugs;
  }

  /** Existencias y vendidos, con cuenta. */
  private readInventory(): Promise<boolean> {
    return this.readPages(
      'inventory',
      (page) => this.client.listAccountProducts(page, this.signal),
      this.inventory,
      (raw) => {
        const { data } = accountProductSchema.safeParse(raw);
        return data && [data.id, data];
      },
    );
  }

  /**
   * La lista puede callar productos: un combo tapa al producto con su mismo id.
   * Se pide la ficha de los que faltan. El 404 propio de la tienda es que no se
   * muestra al público, salvo que la cuenta diga lo contrario.
   */
  private async readMissing(slugs: string[]): Promise<void> {
    const seen = new Set(
      [...this.listed.values()]
        .filter((item) => item.kind === 'product')
        .map((item) => item.slug),
    );
    const visible = new Map(
      [...this.inventory.values()].map((p) => [p.slug, p.visible]),
    );
    const missing = slugs.filter((slug) => !seen.has(slug));
    this.hidden.push(...missing.filter((slug) => visible.get(slug) === false));
    const pending = missing.filter((slug) => visible.get(slug) !== false);
    const allowed = pending.slice(0, this.options.maxDetails ?? MAX_DETAILS);

    let asked = 0;
    let failures = 0;
    let lastFailure: StoreIssueCode = 'PAGE_LIMIT';
    for (const slug of allowed) {
      if (this.stoppedBy || failures === MAX_FAILURES_IN_A_ROW) break;
      asked++;
      try {
        this.checkTime();
        const detail = await this.client.showProduct(slug, this.signal);
        this.details.push({ slug, detail });
        failures = 0;
      } catch (error) {
        const code = codeOf(error);
        if (code === 'NOT_FOUND') {
          if (visible.get(slug))
            this.addIssue(
              'detail',
              code,
              `ficha ${slug}: la tienda no la muestra, pero la cuenta dice que es visible`,
            );
          else this.hidden.push(slug);
          failures = 0;
          continue;
        }
        failures++;
        lastFailure = code;
        this.fail('detail', `ficha ${slug}`, error);
      }
    }
    const left = pending.length - asked;
    if (left > 0)
      this.addIssue(
        'detail',
        this.stoppedBy ?? lastFailure,
        `quedan ${left} fichas sin leer`,
      );
  }

  /** Recorre las páginas; true si llegó a la última, aunque alguna fallara. */
  private async readPages<T>(
    stage: Stage,
    load: (page: number) => Promise<Page>,
    into: Map<string, T>,
    parse: (raw: unknown) => [string, T] | undefined,
  ): Promise<boolean> {
    const maxPages = this.options.maxPages ?? MAX_PAGES;
    let lastPage = 1;
    let total: number | undefined;
    let changed = false;
    for (let number = 1; number <= lastPage; number++) {
      if (number > maxPages) {
        this.addIssue(
          stage,
          'PAGE_LIMIT',
          `hay ${lastPage} páginas y el tope es ${maxPages}`,
        );
        return false;
      }
      const page = await this.attempt(stage, `página ${number}`, () =>
        load(number),
      );
      if (!page) {
        // Una página ilegible se salta; con otro fallo no se insiste.
        const { code } = this.issues.at(-1)!;
        const skippable = code === 'INVALID_RESPONSE' || code === 'TOO_LARGE';
        if (this.stoppedBy || !skippable || number === 1) return false;
        continue;
      }
      changed ||= total !== undefined && total !== page.total;
      total = page.total;
      lastPage = page.lastPage;
      const read = page.items.map(parse).filter((entry) => entry !== undefined);
      for (const [id, value] of read) into.set(id, value);
      const broken = page.items.length - read.length;
      if (broken > 0)
        this.addIssue(
          stage,
          'INVALID_ITEM',
          `página ${number}: ${broken} productos ilegibles`,
        );
    }
    // Si algo ya falló, la cuenta no cuadra por eso.
    const failed = this.issues.some((issue) => issue.stage === stage);
    if (!failed && (changed || into.size !== total))
      this.addIssue(
        stage,
        'COUNT_MISMATCH',
        `la tienda dice ${total} productos y se leyeron ${into.size}: cambió durante la lectura`,
      );
    return true;
  }

  private async attempt<T>(
    stage: Stage,
    what: string,
    request: () => Promise<T>,
  ): Promise<T | undefined> {
    // Ya parada: el motivo está anotado donde ocurrió.
    if (this.stoppedBy) return undefined;
    try {
      this.checkTime();
      return await request();
    } catch (error) {
      this.fail(stage, what, error);
      return undefined;
    }
  }

  private checkTime() {
    if (this.now() >= this.deadline) throw new StoreReadError('TIME_LIMIT');
  }

  /** Anota un fallo de la tienda; cualquier otro error es nuestro y se lanza. */
  private fail(stage: Stage, what: string, error: unknown) {
    const code = codeOf(error);
    if (STOPS_ALL.includes(code)) this.stoppedBy = code;
    this.addIssue(stage, code, `${what}: ${(error as Error).message}`);
  }

  private addIssue(stage: Stage, code: StoreIssueCode, message: string) {
    this.issues.push({ stage, code, message });
  }

  private items(): StoreItem[] {
    const listed = [...this.listed.values()];
    const prices = new PriceReader(
      this.options.currency,
      listed.map((item) => this.listPrice(item)),
    );
    const items = listed.map((item) =>
      this.item(
        {
          externalId: externalId(item),
          kind: item.kind,
          slug: item.slug,
          sku: item.kind === 'combo' ? item.sku : null,
          name: item.name,
          brand: item.kind === 'product' ? item.brand : null,
          categories: item.categories,
        },
        prices.read(this.listPrice(item)),
        // Un combo solo sale en la lista si hay de todos sus productos.
        item.kind === 'combo' ? { in_stock: true } : item.stock,
        'list',
      ),
    );
    const found = this.details.map((card) =>
      this.item(
        describeDetail(card),
        prices.read({
          // Todo de la ficha: puede ser de una variante, y la cuenta da el del padre.
          text: card.detail.priceText,
          regularText: card.detail.oldPriceText,
        }),
        card.detail.stock,
        'detail',
      ),
    );
    // La ficha es más nueva que la lista: si se repite un id, vale la ficha.
    const all = [...items, ...found].map((i) => [i.externalId, i] as const);
    return [...new Map(all).values()];
  }

  private listPrice(item: ListItem): RawPrice {
    if (item.kind === 'combo') return comboPrice(item);
    return {
      // Nunca undefined: aquí el importe numérico tenía que venir.
      amount: item.price ?? null,
      text: item.priceText,
      regularAmount: this.accountOf(item)?.regularPrice,
      regularText: item.regularPriceText,
    };
  }

  /** Solo productos: un combo puede tener el id de un producto ajeno. */
  private accountOf(item: { kind: StoreItemKind; id: string }) {
    return item.kind === 'product' ? this.inventory.get(item.id) : undefined;
  }

  private item(
    base: StoreProductDetail,
    prices: ReturnType<PriceReader['read']>,
    shownStock: { in_stock: boolean } | null | undefined,
    source: 'list' | 'detail',
  ): StoreItem {
    const { warnings: priceWarnings, ...amounts } = prices;
    const warnings: StoreWarning[] = [...priceWarnings];
    const hasVariants =
      base.kind === 'product' &&
      variantsOf(shownStock, amounts.priceRange !== null, source);
    if (hasVariants !== false && amounts.salePrice !== null)
      warnings.push('VARIANT_PRICE_UNVERIFIED');
    const id = base.externalId.slice(base.kind.length + 1);
    const account = this.accountOf({ kind: base.kind, id });
    let stock: string | null = null;
    let sold: string | null = null;
    if (account) {
      const [free, ...held] = (account.disponibility ?? []).map(readQuantity);
      const isZero = (quantity: string | null) => (quantity ?? '0') === '0';
      const allZero = free === '0' && held.every(isZero);
      stock = free ?? null;
      sold = readQuantity(account.sold);
      if (hasVariants || (hasVariants === null && allZero && isZero(sold))) {
        stock = sold = null;
        warnings.push('VARIANT_STOCK_UNKNOWN');
      } else {
        if (stock === null) warnings.push('STOCK_INVALID');
        if (sold === null) warnings.push('SOLD_INVALID');
        if (allZero) warnings.push('STOCK_ZERO_UNCERTAIN');
      }
    }
    return {
      ...base,
      sku: base.sku ?? account?.sku ?? null,
      currency: this.options.currency,
      ...amounts,
      hasVariants,
      available: shownStock?.in_stock ?? null,
      stock,
      sold,
      warnings,
    };
  }
}

/**
 * ¿Tiene variantes? La tienda responde null, y no 0, en las existencias de un
 * producto variable, y solo da un rango si hay variantes. Una ficha con
 * existencias no aclara nada: pueden ser las de una variante sin atributos.
 */
function variantsOf(
  shownStock: { in_stock: boolean } | null | undefined,
  hasRange: boolean,
  source: 'list' | 'detail',
): boolean | null {
  if (shownStock === null || hasRange) return true;
  return source === 'detail' || shownStock === undefined ? null : false;
}

const comboPrice = (combo: ComboCard): RawPrice => ({
  amount: combo.salePrice ?? null,
  text: combo.salePriceText,
  regularAmount: combo.regularPrice,
  regularText: combo.regularPriceText,
});

function describeDetail({ slug, detail }: DetailCard): StoreProductDetail {
  return {
    externalId: externalId(detail),
    kind: detail.kind,
    slug,
    sku: detail.sku,
    name: detail.name,
    brand: detail.brand,
    categories: detail.categories,
  };
}

const externalId = ({ kind, id }: { kind: StoreItemKind; id: string }) =>
  `${kind}:${id}`;

function codeOf(error: unknown): StoreIssueCode {
  if (error instanceof StoreReadError) return error.code;
  throw error;
}
