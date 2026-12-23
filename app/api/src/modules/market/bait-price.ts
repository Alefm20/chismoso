// Precio de reclamo: un particular pone 1 USD o 1 CUP para salir en los filtros. No es un
// precio: cuenta como «sin precio» en los Excel, en la recogida diaria y a mano. Lo decide
// solo este archivo. A una tienda no se le aplica: vende tacos, tornillos o tomacorrientes
// a un dólar o menos.
import { Prisma } from '../../generated/prisma/client.js';
import { hostOf } from './confidence-rules.js';

const CURRENCIES = new Set(['USD', 'CUP', 'MLC', 'EUR']);
const CLASSIFIEDS = /revolico/i;

export const BAIT_WARNING = 'Precio de reclamo (1 o menos): se toma como sin precio';

export function isBaitPrice(price: { amount: string; currency: string }, privateSeller: boolean): boolean {
  if (!privateSeller || !CURRENCIES.has(price.currency.trim().toUpperCase())) return false;
  // Con los 4 decimales que se guardan.
  return new Prisma.Decimal(price.amount).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP).lessThanOrEqualTo(1);
}

/** Vende en una web de anuncios: por el tipo de canal, su dirección, la del anuncio o el nombre del vendedor. */
export function isPrivateSeller(from: { channelType?: string; channelUrl?: string | null; url?: string | null; seller?: string | null }): boolean {
  const place = (url: string | null | undefined) => hostOf(url) || (url?.startsWith('importacion:') ? url : '');
  return from.channelType === 'COMPRAVENTA' || [place(from.channelUrl), place(from.url), from.seller ?? ''].some((s) => CLASSIFIEDS.test(s));
}
