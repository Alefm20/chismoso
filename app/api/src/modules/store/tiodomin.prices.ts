import {
  compareDecimals,
  currenciesIn,
} from '../collection/engine/normalize.js';
import type { StoreItem, StoreWarning } from './store.gateway.js';
import {
  formattedAmount,
  formattedPrice,
  readAmount,
} from './tiodomin.money.js';

// Los importes numéricos vienen en la moneda base, sin decirlo; los textos, en
// la de la sesión. Comparar unos con otros descubre una moneda inesperada, y el
// símbolo que coincide sirve para leer lo que solo viene en texto (los rangos).

export interface RawPrice {
  /** Importe de venta numérico; undefined si la consulta solo da el texto. */
  amount?: number | string | null;
  /** Importe de venta en texto, o un rango. */
  text: string | null;
  regularAmount?: number | string | null;
  regularText: string | null;
}

type Prices = Pick<StoreItem, 'regularPrice' | 'salePrice' | 'priceRange'> & {
  warnings: StoreWarning[];
};

export class PriceReader {
  /** Símbolo de la moneda base; null si no se pudo deducir sin dudas. */
  private readonly symbol: string | null;

  constructor(
    private readonly currency: string,
    list: RawPrice[],
  ) {
    const symbols = new Set(
      list.flatMap(({ amount, text }) => {
        const read = readAmount(amount);
        const shown = formattedPrice(text);
        return 'value' in read &&
          shown?.amounts.length === 1 &&
          shown.amounts[0] === formattedAmount(read.value) &&
          !this.isForeign(shown.symbol)
          ? [shown.symbol]
          : [];
      }),
    );
    this.symbol = symbols.size === 1 ? [...symbols][0] : null;
  }

  read(raw: RawPrice): Prices {
    const none = { regularPrice: null, salePrice: null, priceRange: null };
    const shown = formattedPrice(raw.text);
    if (shown?.amounts.length === 2) {
      const range = this.fromText(raw.text);
      if ('warning' in range) return { ...none, warnings: [range.warning] };
      const [min, max] = range.values;
      return compareDecimals(min, max) > 0
        ? { ...none, warnings: ['PRICE_INVALID'] }
        : { ...none, priceRange: { min, max }, warnings: [] };
    }

    const sale = this.sale(raw);
    if ('warning' in sale && sale.warning.startsWith('CURRENCY'))
      return { ...none, warnings: [sale.warning] };
    const regularPrice = this.regular(raw);
    const warnings: StoreWarning[] = [];
    if ('warning' in sale) warnings.push(sale.warning);
    if (regularPrice === null) warnings.push('REGULAR_PRICE_UNKNOWN');
    return {
      ...none,
      salePrice: 'value' in sale ? sale.value : null,
      regularPrice,
      warnings,
    };
  }

  private sale(raw: RawPrice): { value: string } | { warning: StoreWarning } {
    if (raw.amount === undefined) {
      const read = this.fromText(raw.text);
      return 'warning' in read ? read : { value: read.values[0] };
    }
    const read = readAmount(raw.amount);
    if ('warning' in read) return read;
    const shown = formattedPrice(raw.text);
    if (!shown) return { warning: 'CURRENCY_UNVERIFIED' };
    return this.isForeign(shown.symbol) ||
      (this.symbol !== null && shown.symbol !== this.symbol) ||
      shown.amounts[0] !== formattedAmount(read.value)
      ? { warning: 'CURRENCY_MISMATCH' }
      : read;
  }

  private regular(raw: RawPrice): string | null {
    const exact = readAmount(raw.regularAmount);
    if ('value' in exact) return exact.value;
    const read = this.fromText(raw.regularText);
    return 'values' in read && read.values.length === 1 ? read.values[0] : null;
  }

  /** Importes de un texto, solo si su símbolo es el de la moneda base. */
  private fromText(
    text: string | null,
  ): { values: string[] } | { warning: StoreWarning } {
    if (!text) return { warning: 'PRICE_MISSING' };
    const shown = formattedPrice(text);
    if (!shown) return { warning: 'PRICE_INVALID' };
    if (this.isForeign(shown.symbol)) return { warning: 'CURRENCY_MISMATCH' };
    if (this.symbol === null) return { warning: 'CURRENCY_UNVERIFIED' };
    if (shown.symbol !== this.symbol) return { warning: 'CURRENCY_MISMATCH' };
    const values: string[] = [];
    for (const amount of shown.amounts) {
      const read = readAmount(amount);
      if ('warning' in read) return read;
      values.push(read.value);
    }
    return { values };
  }

  /** «$» y la falta de símbolo no dicen nada; lo demás debe ser de la moneda. */
  private isForeign(symbol: string): boolean {
    if (symbol === '' || symbol === '$') return false;
    return !(
      currenciesIn(symbol).includes(this.currency) ||
      symbol.toUpperCase() === this.currency ||
      symbol === ownSymbol(this.currency)
    );
  }
}

/** El signo habitual de una moneda: «£» para GBP. */
const ownSymbol = (currency: string) =>
  new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
  })
    .formatToParts(0)
    .find((part) => part.type === 'currency')?.value;
