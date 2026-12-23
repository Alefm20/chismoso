// Bloques de mercado del chat. La API pasa el resultado de get_competitor, get_product y
// get_price_history (app/claude/src) como `competitor`, `product` y `price-change`. Son datos que
// escribieron otros: aquí se quedan solo los campos conocidos y con buena forma.
import { isDecimalString } from "@/lib/format";

type Json = Record<string, unknown>;

export interface CompetitorBlock {
  id: string;
  name: string;
  website: string | null;
  province: string | null;
  sells: string[];
  brands: string[];
  offers: number | null;
  health: "OK" | "DEGRADADO" | "ROTO" | null;
  lastReadAt: string | null;
  archived: boolean;
}

export interface ProductBlock {
  id: string;
  sku: string;
  name: string;
  stock: string | null;
  archived: boolean;
  model: { name: string; type: string | null; category: string | null; comparable: string | null } | null;
}

export interface PriceBlockPoint {
  date: string;
  amount: string;
  currency: string;
  amountUsd: string | null;
}

export interface PriceChangeBlock {
  offer: {
    id: string;
    title: string;
    competitor: string | null;
    channel: string | null;
    confidence: "CONFIRMADO" | "RUMOR" | "DUDOSO" | null;
    available: boolean;
    lastSeenAt: string | null;
  };
  /** Cuántos precios ha tenido. */
  total: number;
  /** El vigente. */
  now: PriceBlockPoint;
  /** El anterior distinto; null si solo ha tenido uno. */
  before: PriceBlockPoint | null;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CURRENCY = /^[A-Z]{3}$/;

const object = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const uuid = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);
const instant = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);
const amount = (v: unknown) => (typeof v === "string" && isDecimalString(v) && !v.startsWith("-") ? v : null);
const texts = (v: unknown) => (Array.isArray(v) ? v.map(text).filter((t) => t !== null) : []);
const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
const oneOf = <T extends string>(v: unknown, values: readonly T[]) => values.find((x) => x === v) ?? null;

export function asCompetitor(data: Json): CompetitorBlock | null {
  const id = uuid(data.id);
  const name = text(data.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    website: text(data.website),
    province: text(data.province),
    sells: texts(data.sells),
    brands: texts(data.brands),
    offers: count(data.offers),
    health: oneOf(data.health, ["OK", "DEGRADADO", "ROTO"]),
    lastReadAt: instant(data.lastReadAt),
    archived: data.archived === true,
  };
}

export function asProduct(data: Json): ProductBlock | null {
  const id = uuid(data.id);
  const name = text(data.name);
  const sku = text(data.sku);
  if (!id || !name || !sku) return null;
  const m = object(data.model);
  const modelName = m && [text(m.brand), text(m.model)].filter(Boolean).join(" ");
  return {
    id,
    sku,
    name,
    stock: amount(data.stock),
    archived: data.archived === true,
    model: m && modelName ? { name: modelName, type: text(m.type), category: text(m.category), comparable: text(m.comparable) } : null,
  };
}

function asPoint(v: unknown): PriceBlockPoint | null {
  const p = object(v);
  const date = instant(p?.date);
  const value = amount(p?.amount);
  const currency = text(p?.currency);
  if (!date || !value || !currency || !CURRENCY.test(currency)) return null;
  return { date, amount: value, currency, amountUsd: amount(p?.amountUsd) };
}

export function asPriceChange(data: Json): PriceChangeBlock | null {
  const offer = object(data.offer);
  const id = uuid(offer?.id);
  const title = text(offer?.title);
  if (!offer || !id || !title || !Array.isArray(data.prices)) return null;
  // Vienen del más antiguo al más nuevo. Si uno no se entiende, no se compara con otro en su lugar.
  const points = data.prices.map(asPoint);
  const now = points.at(-1);
  if (!now) return null;
  const before = points.at(-2) ?? null;
  return {
    offer: {
      id,
      title,
      competitor: text(object(offer.competitor)?.name),
      channel: text(offer.channel),
      confidence: oneOf(offer.confidence, ["CONFIRMADO", "RUMOR", "DUDOSO"]),
      available: offer.available === true,
      lastSeenAt: instant(offer.lastSeenAt),
    },
    total: count(data.total) ?? points.length,
    now,
    before,
  };
}

export type PriceMove = { direction: "up" | "down" | "same"; percent: number | null } | { direction: "currency" };

/** Cuánto cambió, en la misma moneda: el equivalente en USD puede moverse solo por la tasa. */
export function priceMove(before: PriceBlockPoint, now: PriceBlockPoint): PriceMove {
  if (before.currency !== now.currency) return { direction: "currency" };
  const [a, b] = [Number(before.amount), Number(now.amount)];
  return { direction: b > a ? "up" : b < a ? "down" : "same", percent: a > 0 ? (Math.abs(b - a) / a) * 100 : null };
}
