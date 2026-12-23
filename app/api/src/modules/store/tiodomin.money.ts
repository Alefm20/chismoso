import type { StoreWarning } from './store.gateway.js';

export type Amount = { value: string } | { warning: StoreWarning };

// Un double conserva 15 cifras; con más, ya no es el número que se escribió.
const MAX_DIGITS = 15;

/** Decimal canónico tal como se escribió, o undefined si no es un número normal. */
function decimalText(raw: unknown): string | undefined {
  if (typeof raw !== 'number' && typeof raw !== 'string') return undefined;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(raw).trim());
  if (!match) return undefined;
  const whole = match[2].replace(/^0+(?=\d)/, '');
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  if ((whole + fraction).replace(/^0+/, '').length > MAX_DIGITS)
    return undefined;
  const value = fraction ? `${whole}.${fraction}` : whole;
  return value === '0' ? value : match[1] + value;
}

/** Importe positivo como texto decimal. Lo ausente, el 0 y lo raro se marcan. */
export function readAmount(raw: unknown): Amount {
  if (raw === null || raw === undefined || raw === '')
    return { warning: 'PRICE_MISSING' };
  const value = decimalText(raw);
  if (value === undefined || value.startsWith('-'))
    return { warning: 'PRICE_INVALID' };
  return value === '0' ? { warning: 'PRICE_ZERO' } : { value };
}

const QUANTITY = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
const QUANTITY_DECIMALS = 4;

/**
 * Existencias o vendidos: 0 y negativos valen; lo que no consta es null. La
 * tienda los calcula en coma flotante (10,1 − 3,2 = 6.8999999999999995): se
 * redondean a los cuatro decimales que se guardan.
 */
export function readQuantity(raw: unknown): string | null {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const text = String(raw).trim();
  if (!QUANTITY.test(text)) return null;
  return decimalText(Number(text).toFixed(QUANTITY_DECIMALS)) ?? null;
}

/** Los dos decimales con los que la tienda escribe un importe en texto. */
export function formattedAmount(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  const digits = fraction.padEnd(3, '0');
  const cents =
    BigInt(whole + digits.slice(0, 2)) + (digits[2] >= '5' ? 1n : 0n);
  const text = cents.toString().padStart(3, '0');
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

export interface FormattedPrice {
  symbol: string;
  /** Uno, o el mínimo y el máximo si es un rango. */
  amounts: string[];
}

// number_format(…, 2, '.', ',') con el símbolo delante o detrás.
const FORMATTED =
  /^([^\d\s,.-][^\d,.-]*)?((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(?: ([^\d\s,.-][^\d,.-]*))?$/;

export function formattedPrice(text: unknown): FormattedPrice | null {
  if (typeof text !== 'string') return null;
  const parts = text.trim().split(' - ');
  if (parts.length > 2) return null;
  const read = parts.map((part) => FORMATTED.exec(part.trim()));
  const symbols = read.map((m) => (m?.[1] ?? m?.[3] ?? '').trim());
  if (read.some((m) => !m) || new Set(symbols).size !== 1) return null;
  return {
    symbol: symbols[0],
    amounts: read.map((m) => m![2].replaceAll(',', '')),
  };
}
