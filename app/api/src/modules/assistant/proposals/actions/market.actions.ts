import { z } from 'zod';
import { conflict, notFound, unprocessable } from '../../../../core/errors/app-error.js';
import type { TenantTx } from '../../../../core/prisma/prisma.service.js';
import { CompetitorsService } from '../../../market/competitors.service.js';
import { CreateCompetitorSchema, CreateOfferSchema, UpdateOfferSchema } from '../../../market/market.schemas.js';
import { DEFAULT_TZ, todayIn } from '../../../fx/exchange-rate.service.js';
import { MatchesService } from '../../../market/matches.service.js';
import { OffersService } from '../../../market/offers.service.js';
import type { ProposalApi } from '../proposal-api.js';
import { decimalText, plainDecimal, summaryOf } from '../proposal-text.js';
import type { ProposalActions } from './proposal-action.js';
import { archiving, type Done, quote, sameAsShown, visible, VISIBLE } from './same-as-shown.js';

// Ninguna acepta teléfonos, correos ni nombres de vendedores: los contactos los guarda
// una persona en la ficha. Los precios entran por OffersService (OfferPriceService).

type Competitor = Awaited<ReturnType<CompetitorsService['create']>>;

// ---------- Competencias ----------
const updateCompetitorSchema = CreateCompetitorSchema.partial()
  .extend({ competitorId: z.uuid() })
  .refine((v) => Object.keys(v).length > 1, 'indica al menos un cambio')
  .refine(visible, VISIBLE);
const createCompetitorSchema = CreateCompetitorSchema.refine(visible, VISIBLE);

const text = (v: string | null) => (v === null || v === '' ? 'sin dato' : quote(v));
const list = (v: string[]) => (v.length === 0 ? 'sin dato' : v.map(quote).join(', '));
/** Los datos de la ficha, con los nombres que usa la pantalla. */
const COMPETITOR_FIELDS: [string, (c: Competitor) => string][] = [
  ['Nombre', (c) => quote(c.name)],
  ['Web', (c) => c.website ?? 'sin dato'],
  ['Provincia', (c) => text(c.province)],
  ['Dónde vende', (c) => list(c.channels)],
  ['Qué vende', (c) => list(c.categories)],
  ['Marcas', (c) => list(c.brands)],
  ['Formas de pago', (c) => text(c.payment)],
  ['Entrega', (c) => text(c.delivery)],
  ['Garantía', (c) => text(c.warranty)],
];

const hostOf = (url: string | null) => (url && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : null);

/** Otra con el mismo nombre o la misma web, también archivada: una repetida parte su historial en dos. */
async function assertNotRepeated(tx: TenantTx, c: Competitor) {
  const others = await tx.competitor.findMany({ where: { id: { not: c.id } }, select: { name: true, website: true, archivedAt: true } });
  const host = hostOf(c.website);
  const same = others.find((o) => CompetitorsService.nameKey(o.name) === CompetitorsService.nameKey(c.name) || (host !== null && hostOf(o.website) === host));
  if (same) throw conflict('COMPETITOR_EXISTS', `Ya hay una competencia con ese nombre o esa web: ${quote(same.name)}${same.archivedAt ? ', archivada; se recupera en la pantalla Competencias' : ''}`);
}

const createCompetitorNow = (api: ProposalApi, params: z.infer<typeof createCompetitorSchema>): Promise<Done> =>
  api.write('competidores.crear', 'competitor', async (tx) => {
    const c = await api.service(CompetitorsService).create(api.request(), params);
    await assertNotRepeated(tx, c);
    const fields = COMPETITOR_FIELDS.slice(1).map(([label, show]) => show(c) !== 'sin dato' && `${label}: ${show(c)}`);
    return { result: { competitorId: c.id }, summary: summaryOf(`Añadir la competencia ${quote(c.name)}`, ...fields) };
  });

const updateCompetitorNow = (api: ProposalApi, { competitorId, ...changes }: z.infer<typeof updateCompetitorSchema>): Promise<Done> =>
  api.write('competidores.editar', 'competitor', async (tx) => {
    const [ctx, competitors] = [api.request(), api.service(CompetitorsService)];
    // En espera hasta guardar: lo que se compara es lo que se cambia. RLS deja solo las de la empresa.
    await tx.$queryRaw`SELECT id FROM competitor WHERE id = ${competitorId}::uuid FOR UPDATE`;
    const before = await competitors.get(ctx, competitorId);
    const after = await competitors.update(ctx, competitorId, changes);
    const lines = COMPETITOR_FIELDS.flatMap(([label, show]) => (show(before) === show(after) ? [] : [`${label}: ${show(before)} → ${show(after)}`]));
    if (lines.length === 0) throw conflict('COMPETITOR_SAME', 'La ficha ya está así: no hay nada que cambiar');
    if (changes.name !== undefined || changes.website) await assertNotRepeated(tx, after);
    return { result: { competitorId }, summary: summaryOf(`Cambiar la competencia ${quote(before.name)}`, ...lines) };
  });

const archiveCompetitorSchema = z.object({ competitorId: z.uuid(), action: archiving }).strict();
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const archiveCompetitorNow = async (api: ProposalApi, { competitorId, action }: z.infer<typeof archiveCompetitorSchema>): Promise<Done> => {
  const archive = action === 'archivar';
  return api.write(archive ? 'competidores.archivar' : 'competidores.editar', 'competitor', async (tx) => {
    const [ctx, competitors] = [api.request(), api.service(CompetitorsService)];
    await tx.$queryRaw`SELECT id FROM competitor WHERE id = ${competitorId}::uuid FOR UPDATE`;
    const c = await competitors.get(ctx, competitorId);
    if (archive === (c.archivedAt !== null)) throw conflict('COMPETITOR_SAME', archive ? 'La competencia ya está archivada' : 'La competencia no está archivada: no hay nada que recuperar');
    if (archive) await competitors.archive(ctx, competitorId);
    else await competitors.update(ctx, competitorId, { archived: false });
    const has = `Tiene ${count(c.offerCount, 'oferta', 'ofertas')} y ${count(c.sources.length, 'canal', 'canales')}`;
    return {
      result: { competitorId },
      summary: archive
        ? summaryOf(`Archivar la competencia ${quote(c.name)}`, `${has}: no se archivan, y los canales se siguen leyendo`, 'No se borra: se puede recuperar')
        : summaryOf(`Recuperar la competencia ${quote(c.name)}`, has, 'Vuelve a la lista de competencias'),
    };
  });
};

// ---------- Ofertas ----------
const offer = CreateOfferSchema.shape;
const createOfferSchema = z
  .object({
    /** Sin él se usa el canal de anotar a mano; si no hay ninguno, se crea. */
    channelId: z.uuid().optional(),
    title: offer.title,
    price: decimalText.refine((s) => !/^[0.]+$/.test(s), 'el precio debe ser mayor que 0'),
    currency: offer.currency.unwrap(),
    date: offer.date,
    competitorId: z.uuid().optional(),
    kind: offer.kind,
    itemType: offer.itemType,
    brand: offer.brand,
    sku: offer.sku,
    condition: offer.condition,
    province: offer.province,
    url: offer.url,
    note: offer.note,
  })
  .strict()
  .refine(visible, VISIBLE);

const MANUAL_CHANNEL = 'Anotadas a mano';
const channelFields = { id: true, name: true } as const;

/** Un precio dicho por alguien no va a un canal que se lee solo: allí parecería leído de la web. */
async function manualChannel(api: ProposalApi, tx: TenantTx, channelId: string | undefined) {
  const where = { archivedAt: null, type: { in: ['MANUAL', 'IMPORTACION'] as ('MANUAL' | 'IMPORTACION')[] } };
  if (channelId) {
    const found = await tx.sourceChannel.findFirst({ where: { ...where, id: channelId }, select: channelFields });
    if (!found) throw unprocessable('CHANNEL_INVALID', 'Ese canal no existe o se lee solo: los precios dichos por una persona van a un canal anotado a mano');
    return { ...found, isNew: false };
  }
  const found = await tx.sourceChannel.findMany({ where: { ...where, type: 'MANUAL' }, select: channelFields, orderBy: { name: 'asc' }, take: 11 });
  const usual = found.length === 1 ? found[0] : found.find((c) => c.name === MANUAL_CHANNEL);
  if (usual) return { ...usual, isNew: false };
  if (found.length > 1) {
    throw unprocessable('CHANNEL_AMBIGUOUS', `Hay varios canales anotados a mano: pregunta cuál y repite con su channelId. ${found.slice(0, 10).map((c) => `${quote(c.name)} (${c.id})`).join(', ')}`);
  }
  const created = await api.write('canales.crear', 'source_channel', () => api.service(OffersService).createChannel(api.request(), { name: MANUAL_CHANNEL, type: 'MANUAL' }));
  return { id: created.id, name: created.name, isNew: true };
}

const CONFIDENCE = { CONFIRMADO: 'confirmado', RUMOR: 'rumor', DUDOSO: 'dudoso' } as const;

const createOfferNow = (api: ProposalApi, { channelId, ...input }: z.infer<typeof createOfferSchema>): Promise<Done> =>
  api.write('ofertas.crear', 'offer', async (tx) => {
    const ctx = api.request();
    const channel = await manualChannel(api, tx, channelId);
    const repeated = await tx.offer.count({ where: { channelId: channel.id, archivedAt: null, title: { equals: input.title.replace(/[\\%_]/g, (c) => `\\${c}`), mode: 'insensitive' } } });
    const o = await api.service(OffersService).create(ctx, { ...input, channelId: channel.id });
    await api.service(MatchesService).suggestForNew(ctx, o.id);
    const point = o.history.at(-1);
    return {
      result: { offerId: o.id },
      summary: summaryOf(
        `Anotar ${o.kind === 'SOLICITUD' ? 'la solicitud de compra' : 'la oferta'} ${quote(o.title)}`,
        point && `Precio: ${plainDecimal(point.amount)} ${point.currency}${point.currency === 'USD' ? '' : point.amountUsd ? ` (${plainDecimal(point.amountUsd)} USD)` : ' (sin tasa para pasarlo a USD)'}`,
        point && `Fecha: ${point.date}`,
        `Competencia: ${o.competitor ? quote(o.competitor.name) : 'sin indicar'}`,
        `Canal: ${quote(channel.name)}${channel.isNew ? ' (se crea)' : ''}`,
        o.itemType === 'SERVICIO' && 'Es un servicio',
        o.brand && `Marca: ${quote(o.brand)}`,
        o.sku && `Referencia: ${quote(o.sku)}`,
        o.condition && `Condición: ${quote(o.condition)}`,
        o.province && `Provincia: ${quote(o.province)}`,
        o.url && `Enlace: ${o.url}`,
        o.note && `Nota: ${quote(o.note)}`,
        `Confianza: ${CONFIDENCE[o.confidence]}`,
        repeated > 0 && `Atención: ya hay ${repeated === 1 ? 'una oferta' : `${repeated} ofertas`} con ese título en este canal`,
      ),
    };
  });

type Offer = Awaited<ReturnType<OffersService['get']>>;
type Priced = { amount: string; currency: string; amountUsd: string | null };
const priceText = ({ amount, currency, amountUsd }: Priced) => `${plainDecimal(amount)} ${currency}${currency === 'USD' ? '' : amountUsd ? ` (${plainDecimal(amountUsd)} USD)` : ' (sin tasa para pasarlo a USD)'}`;
const current = (o: Offer) => (o.price !== null && o.currency ? priceText({ amount: o.price, currency: o.currency, amountUsd: o.priceUsd }) : 'sin precio');
const whose = (o: Offer) => `Competencia: ${o.competitor ? quote(o.competitor.name) : 'sin indicar'}`;

const archiveOfferSchema = z.object({ offerId: z.uuid(), action: archiving }).strict();

const archiveOfferNow = async (api: ProposalApi, { offerId, action }: z.infer<typeof archiveOfferSchema>): Promise<Done> => {
  const archive = action === 'archivar';
  return api.write(archive ? 'ofertas.archivar' : 'ofertas.editar', 'offer', async (tx) => {
    const [ctx, offers] = [api.request(), api.service(OffersService)];
    await tx.$queryRaw`SELECT id FROM offer WHERE id = ${offerId}::uuid FOR UPDATE`;
    const o = await offers.get(ctx, offerId);
    if (archive === (o.archivedAt !== null)) throw conflict('OFFER_SAME', archive ? 'La oferta ya está archivada' : 'La oferta no está archivada: no hay nada que recuperar');
    if (archive) await offers.archive(ctx, offerId);
    else await offers.update(ctx, offerId, { archived: false });
    const about = [`Precio: ${current(o)}`, whose(o), `Canal: ${quote(o.channel.name)}`, o.match && `Unida a ${quote(`${o.match.brand} ${o.match.model}`)}`];
    const kept = `Su historial (${count(o.history.length, 'precio', 'precios')}) se conserva`;
    return {
      result: { offerId },
      summary: archive
        ? summaryOf(`Archivar la oferta ${quote(o.title)}`, ...about, 'Deja de contar en listas, medianas y avisos, aunque se vuelva a leer', `${kept} y se puede recuperar`)
        : summaryOf(`Recuperar la oferta ${quote(o.title)}`, ...about, 'Vuelve a contar en listas, medianas y avisos', kept),
    };
  });
};

const { currency, date, confidence, note, available } = UpdateOfferSchema.shape;
const updateOfferSchema = z
  .object({ offerId: z.uuid(), price: createOfferSchema.shape.price.optional(), currency, date, confidence, note, available })
  .strict()
  .refine((v) => Object.keys(v).length > 1, 'indica al menos un cambio')
  .refine((v) => v.price !== undefined || (v.currency === undefined && v.date === undefined), 'la moneda y la fecha van con un precio')
  .refine(visible, VISIBLE);

const updateOfferNow = (api: ProposalApi, { offerId, ...changes }: z.infer<typeof updateOfferSchema>): Promise<Done> =>
  api.write('ofertas.editar', 'offer', async (tx) => {
    const [ctx, offers] = [api.request(), api.service(OffersService)];
    await tx.$queryRaw`SELECT id FROM offer WHERE id = ${offerId}::uuid FOR UPDATE`;
    const before = await offers.get(ctx, offerId);
    const after = await offers.update(ctx, offerId, changes);
    const change = (label: string, show: (o: Offer) => string) => show(before) !== show(after) && `${label}: ${show(before)} → ${show(after)}`;
    const seen = changes.date ?? todayIn(DEFAULT_TZ);
    const known = new Set(before.history.map((h) => `${h.date} ${h.amount} ${h.currency}`));
    const added = after.history.find((h) => h.date === seen && !known.has(`${h.date} ${h.amount} ${h.currency}`));
    let price: string | false = false;
    if (after.priceUpdate?.currentChanged) price = `Precio: ${current(before)} → ${current(after)}, visto el ${seen}`;
    else if (added && after.priceUpdate?.late) price = `Precio anterior: ${priceText(added)} el ${seen} (el precio vigente no cambia: ${current(before)})`;
    else if (after.lastSeenAt !== before.lastSeenAt && todayIn(DEFAULT_TZ, new Date(before.lastSeenAt)) < seen) price = `Mismo precio, visto otra vez el ${seen}: ${current(after)}`;
    const lines = [
      price,
      change('Confianza', (o) => CONFIDENCE[o.confidence]),
      change('Disponible', (o) => (o.available ? 'sí' : 'no')),
      change('Nota', (o) => text(o.note)),
    ].filter((l) => typeof l === 'string');
    if (lines.length === 0) throw conflict('OFFER_SAME', 'La oferta ya está así: no hay nada que cambiar');
    return { result: { offerId }, summary: summaryOf(`Cambiar la oferta ${quote(before.title)}`, ...lines) };
  });

// ---------- Emparejar ----------
const matchOfferSchema = z
  .object({
    offerId: z.uuid(),
    /** La marca y modelo, no el producto de la empresa. */
    modelId: z.uuid(),
    /** La oferta ya tiene otro y se cambia. */
    replace: z.boolean().default(false),
  })
  .strict();

async function matchOfferNow(api: ProposalApi, { offerId, modelId, replace }: z.infer<typeof matchOfferSchema>): Promise<Done> {
  const [ctx, matches] = [api.request(), api.service(MatchesService)];
  return api.together(async () => {
    const before = await api.service(OffersService).get(ctx, offerId);
    if (before.match?.masterProductId === modelId) throw conflict('MATCH_SAME', 'La oferta ya está unida a ese producto');
    const known = before.matches.find((m) => m.masterProductId === modelId);
    const suggested = known?.status === 'PENDIENTE' ? (await matches.queue(ctx, { offer: offerId, suggested: true, page: 1, pageSize: 1 })).items[0]?.suggestions.find((s) => s.id === known.id) : undefined;
    // Una sugerencia se confirma como en la cola; lo demás es elegirlo a mano.
    const m =
      suggested && !before.match
        ? await api.write('ofertas.emparejar.confirmar', 'offer_product_match', () => matches.confirm(ctx, suggested.id))
        : await api.write('ofertas.emparejar.elegir', 'offer_product_match', () => matches.manual(ctx, offerId, { masterProductId: modelId, replace }));
    return {
      result: { matchId: m.id },
      summary: summaryOf(
        `Unir la oferta ${quote(before.title)} con ${quote(`${m.brand} ${m.model}`)}`,
        before.match && `Sustituye a ${quote(`${before.match.brand} ${before.match.model}`)}`,
        `Competencia: ${before.competitor ? quote(before.competitor.name) : 'sin indicar'}`,
        `Canal: ${quote(before.channel.name)}`,
        before.condition && `Condición: ${quote(before.condition)}`,
        suggested && suggested.reasons.length > 0 && `Coincide: ${suggested.reasons.join('; ')}`,
        suggested ? suggested.warnings.length > 0 && `Comprueba: ${suggested.warnings.join('; ')}` : 'Comprueba: el sistema no la había sugerido',
        known?.status === 'RECHAZADO' && 'Atención: una persona ya rechazó esta unión',
      ),
    };
  });
}

const rejectMatchSchema = matchOfferSchema.pick({ offerId: true, modelId: true }).strict();

const rejectMatchNow = (api: ProposalApi, { offerId, modelId }: z.infer<typeof rejectMatchSchema>): Promise<Done> =>
  api.write('ofertas.emparejar.rechazar', 'offer_product_match', async () => {
    const ctx = api.request();
    const o = await api.service(OffersService).get(ctx, offerId);
    const m = o.matches.find((x) => x.masterProductId === modelId);
    if (!m) throw notFound('Esa unión no está sugerida para esta oferta');
    // Solo una sugerencia: una unión ya hecha se cambia por otra con propose_match.
    await api.service(MatchesService).reject(ctx, m.id);
    return {
      result: { matchId: m.id },
      summary: summaryOf(`Rechazar que la oferta ${quote(o.title)} sea ${quote(`${m.brand} ${m.model}`)}`, whose(o), `Canal: ${quote(o.channel.name)}`, 'Esa sugerencia deja de salir en Emparejar; se puede unir a mano más adelante'),
    };
  });

// Acciones de competencias, ofertas y emparejamiento que confirma la persona. Las que
// llegaron después se llaman como su tool. Los contactos se guardan en la pantalla.
export const MARKET_ACTIONS = {
  // Añade una competencia (propose_competitor).
  create_competitor: sameAsShown({ permission: 'competidores.editar', schema: createCompetitorSchema }, createCompetitorNow),
  // Cambia datos de su ficha (update_competitor).
  update_competitor: sameAsShown({ permission: 'competidores.editar', schema: updateCompetitorSchema }, updateCompetitorNow),
  // Anota una oferta con su precio (propose_offer).
  create_offer: sameAsShown({ permission: 'ofertas.editar', schema: createOfferSchema }, createOfferNow),
  // Une una oferta con una marca y modelo (propose_match).
  match_offer: sameAsShown({ permission: 'ofertas.editar', schema: matchOfferSchema }, matchOfferNow),
  propose_archive_competitor: sameAsShown({ permission: 'competidores.editar', schema: archiveCompetitorSchema }, archiveCompetitorNow),
  propose_archive_offer: sameAsShown({ permission: 'ofertas.editar', schema: archiveOfferSchema }, archiveOfferNow),
  propose_offer_update: sameAsShown({ permission: 'ofertas.editar', schema: updateOfferSchema }, updateOfferNow),
  propose_match_rejection: sameAsShown({ permission: 'ofertas.editar', schema: rejectMatchSchema }, rejectMatchNow),
} satisfies ProposalActions;
