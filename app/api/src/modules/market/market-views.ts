// Vistas JSON del mercado. Nunca incluyen nombres ni teléfonos de contacto: solo si
// los hay. Los datos salen únicamente por GET /competitors/{id}/contacts y
// GET /offers/{id}/seller (contactos.ver).
import type { Prisma } from '../../generated/prisma/client.js';
import { isWebUrl } from './market.schemas.js';

export const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toFixed(4));
export const day = (d: Date) => d.toISOString().slice(0, 10);
/** Una dirección que otro proceso guardó sin validar no sale como enlace. */
const link = (url: string | null) => (url !== null && isWebUrl(url) ? url : null);

/** base_url es obligatoria y única: un canal sin web lleva esta marca, que no se enseña. */
export const NO_WEB = 'manual:';

export const offerInclude = {
  channel: { select: { id: true, name: true, type: true } },
  competitor: { select: { id: true, name: true } },
  matches: {
    where: { status: 'CONFIRMADO' },
    take: 1,
    include: { masterProduct: { select: { brand: true, model: true } } },
  },
} satisfies Prisma.OfferInclude;
export type OfferRow = Prisma.OfferGetPayload<{ include: typeof offerInclude }>;

type MatchRow = { id: string; masterProductId: string; status: string; method: string; confidence: Prisma.Decimal; masterProduct: { brand: string; model: string } };
export const matchView = (m: MatchRow) => ({
  id: m.id,
  masterProductId: m.masterProductId,
  brand: m.masterProduct.brand,
  model: m.masterProduct.model,
  status: m.status,
  method: m.method,
  confidence: m.confidence.toFixed(4),
});

export function offerView(o: OfferRow) {
  return {
    id: o.id,
    title: o.title,
    externalId: o.externalId,
    kind: o.kind,
    itemType: o.itemType,
    categoryId: o.categoryId,
    brand: o.brand,
    sku: o.sku,
    channel: { id: o.channel.id, name: o.channel.name, type: o.channel.type as string },
    competitor: o.competitor ? { id: o.competitor.id, name: o.competitor.name } : null,
    hasSellerName: Boolean(o.sellerName || o.sellerNameEnc?.length),
    hasSellerPhone: Boolean(o.sellerPhoneEnc?.length),
    province: o.province,
    price: dec(o.currentPrice),
    currency: o.currency?.trim() ?? null,
    priceUsd: dec(o.currentPriceUsd),
    usdMissing: o.currentPrice !== null && o.currentPriceUsd === null,
    confidence: o.confidence,
    note: o.note,
    condition: o.condition,
    url: link(o.url),
    available: o.available,
    firstSeenAt: o.firstSeenAt.toISOString(),
    lastSeenAt: o.lastSeenAt.toISOString(),
    archivedAt: o.archivedAt?.toISOString() ?? null,
    match: o.matches[0] ? matchView(o.matches[0]) : null,
  };
}

export const historyView = (h: { date: Date; amount: Prisma.Decimal; currency: string; amountUsd: Prisma.Decimal | null; rate: Prisma.Decimal | null; rateDate: Date | null; rateSeries: string | null }) => ({
  date: day(h.date),
  amount: h.amount.toFixed(4),
  currency: h.currency.trim(),
  amountUsd: dec(h.amountUsd),
  rate: h.rate?.toFixed(10) ?? null,
  rateDate: h.rateDate ? day(h.rateDate) : null,
  rateSeries: h.rateSeries,
  usdMissing: h.amountUsd === null,
});

type ChannelRow = { id: string; name: string; type: string; baseUrl: string; status: string; health: 'OK' | 'DEGRADADO' | 'ROTO' | null };
const sourceView = (c: ChannelRow) => ({ id: c.id, name: c.name, type: c.type, baseUrl: link(c.baseUrl), status: c.status, health: c.health });

export const channelInclude = { _count: { select: { offers: { where: { archivedAt: null } } } } } satisfies Prisma.SourceChannelInclude;
export const channelView = (c: Prisma.SourceChannelGetPayload<{ include: typeof channelInclude }>) => ({
  ...sourceView(c),
  competitorId: c.competitorId,
  offerCount: c._count.offers,
  archivedAt: c.archivedAt?.toISOString() ?? null,
});

export const competitorInclude = {
  sourceChannels: {
    where: { archivedAt: null },
    orderBy: { name: 'asc' },
    include: { runs: { where: { status: 'COMPLETADA' }, orderBy: { startedAt: 'desc' }, take: 1, select: { startedAt: true, endedAt: true } } },
  },
  _count: { select: { offers: { where: { archivedAt: null } }, contacts: { where: { archivedAt: null } } } },
} satisfies Prisma.CompetitorInclude;
export type CompetitorRow = Prisma.CompetitorGetPayload<{ include: typeof competitorInclude }>;

export function competitorView(c: CompetitorRow) {
  const sources = c.sourceChannels.map((s) => ({ ...sourceView(s), lastReadAt: s.runs[0] ? (s.runs[0].endedAt ?? s.runs[0].startedAt).toISOString() : null }));
  return {
    id: c.id,
    name: c.name,
    website: link(c.website),
    province: c.province,
    channels: c.channels,
    categories: c.categories,
    brands: c.brands,
    payment: c.payment,
    delivery: c.delivery,
    warranty: c.warranty,
    health: c.health,
    sources,
    lastReadAt: sources.reduce<string | null>((m, s) => (s.lastReadAt && (!m || s.lastReadAt > m) ? s.lastReadAt : m), null),
    offerCount: c._count.offers,
    contactCount: c._count.contacts,
    archivedAt: c.archivedAt?.toISOString() ?? null,
  };
}
