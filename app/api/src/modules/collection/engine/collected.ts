import type { CollectedItem, SkippedProduct } from '../recipe/recipe.types.js';
import { identityUrl } from '../recipe/site-url.js';

// Unos pocos productos ilegibles son normales; muchos indican una avería.
const MAX_LOST_RATIO = 0.1;
const MIN_LOST = 3;

interface Entry {
  item: CollectedItem;
  /** Fichas conocidas del producto. */
  urls: string[];
  /** Alguna lectura no traía enlace propio. */
  unlinked: boolean;
}

const comparable = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Productos leídos, descartados y retirados de una ejecución. */
export class Collected {
  duplicates = 0;
  private readonly entries = new Map<string, Entry>();
  private readonly conflicts = new Set<string>();
  private readonly lost = new Map<string, SkippedProduct>();
  /** Direcciones que llevan a un producto ya leído: no son una pérdida. */
  private readonly aliases = new Map<string, SkippedProduct>();
  private readonly gone = new Map<string, string | null>();

  get items(): CollectedItem[] {
    return [...this.entries.values()].map((entry) => entry.item);
  }

  get skipped(): SkippedProduct[] {
    return [...this.lost.values(), ...this.aliases.values()];
  }

  /**
   * Guarda un producto o lo une al que ya había con el mismo identificador.
   * Si se contradicen descarta los dos: `CONFLICT`, o `UNKNOWN_URL` si además
   * no se sabe cuál es la ficha de alguno.
   */
  add(
    item: CollectedItem,
    itemUrl?: string,
  ): 'OK' | 'CONFLICT' | 'UNKNOWN_URL' {
    const id = item.externalId;
    const urls = itemUrl ? [itemUrl] : [];
    if (this.conflicts.has(id)) {
      this.duplicates++;
      this.skipAll(urls, item);
      return itemUrl ? 'OK' : 'UNKNOWN_URL';
    }
    const previous = this.entries.get(id);
    if (!previous) {
      this.entries.set(id, { item, urls, unlinked: !itemUrl });
      return 'OK';
    }
    this.duplicates++;
    previous.urls.push(...urls);
    previous.unlinked ||= !itemUrl;
    if (!contradict(previous.item, item)) {
      // Un precio ausente no contradice a uno válido: queda la lectura con precio.
      const best = previous.item.price === null ? item : previous.item;
      const url = [...previous.urls].sort()[0] ?? best.url;
      previous.item = { ...best, url };
      return 'OK';
    }
    this.conflicts.add(id);
    this.entries.delete(id);
    this.skipAll(previous.urls, previous.item);
    return previous.unlinked ? 'UNKNOWN_URL' : 'CONFLICT';
  }

  skip(product: SkippedProduct) {
    const identity = identityUrl(new URL(product.url));
    if (!this.lost.has(identity)) this.lost.set(identity, product);
  }

  /** La dirección redirige a una ficha válida, que se guarda aparte. */
  skipAlias(url: string, categoryKey: string | null) {
    const identity = identityUrl(new URL(url));
    this.aliases.set(identity, { url, categoryKey, reason: 'REDIRECT' });
  }

  /** La ficha respondió 404 o 410. */
  markGone(url: string, categoryKey: string | null) {
    this.gone.set(identityUrl(new URL(url)), categoryKey);
  }

  /** ¿Demasiados descartados o retirados? Sin `categoryKey`, en total. */
  lostTooMany(categoryKey?: string | null): boolean {
    const count = (keys: (string | null)[]) =>
      categoryKey === undefined
        ? keys.length
        : keys.filter((key) => key === categoryKey).length;
    const lost =
      count([...this.lost.values()].map((s) => s.categoryKey)) +
      count([...this.gone.values()]);
    const seen = lost + count(this.items.map((item) => item.categoryKey));
    return lost >= MIN_LOST && lost > seen * MAX_LOST_RATIO;
  }

  private skipAll(urls: string[], item: CollectedItem) {
    const { externalId, categoryKey } = item;
    for (const url of urls)
      this.skip({ url, externalId, categoryKey, reason: 'ID_CONFLICT' });
  }
}

function contradict(a: CollectedItem, b: CollectedItem): boolean {
  const differ = (x: string | null, y: string | null) =>
    x !== null && y !== null && x !== y;
  return (
    differ(a.price, b.price) ||
    differ(a.currency, b.currency) ||
    differ(a.title && comparable(a.title), b.title && comparable(b.title))
  );
}
