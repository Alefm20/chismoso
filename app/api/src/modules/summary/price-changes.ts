// Cambios de precio de las ofertas de la competencia, con el producto nuestro al que
// están emparejadas (solo emparejamientos confirmados). Lo usan el Resumen y los avisos.
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';

type Row = {
  offer_id: string; title: string; competitor_id: string | null; competitor: string | null; product_id: string | null; product: string | null;
  before_amount: string; before_currency: string; before_usd: string | null; amount: string; currency: string; amount_usd: string | null; day: string; total: bigint; ours: bigint;
};
export type PriceChange = {
  offerId: string;
  offerTitle: string;
  competitor: { id: string; name: string } | null;
  /** El producto nuestro; null si la oferta no está emparejada con ninguno. */
  product: { id: string; name: string } | null;
  before: { amount: string; currency: string };
  after: { amount: string; currency: string };
  /** Null si cambió de moneda y falta el valor en USD. */
  changePct: number | null;
  date: string;
};

/** Con una moneda distinta solo se puede comparar en USD. */
export function changePct(before: { amount: string; currency: string; usd: string | null }, after: { amount: string; currency: string; usd: string | null }): number | null {
  const [from, to] = before.currency === after.currency ? [before.amount, after.amount] : [before.usd, after.usd];
  if (from === null || to === null || Number(from) === 0) return null;
  return Math.round(((Number(to) - Number(from)) / Number(from)) * 1000) / 10;
}

/** Ofertas cuyo precio cambió desde ese día: las mismas que cuenta `priceChanges`. */
export async function changedOfferIds(tx: TenantTx, since: string): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT h.offer_id::text AS id
      FROM offer_price_history h
      JOIN offer o ON o.id = h.offer_id AND o.archived_at IS NULL AND o.kind = 'OFERTA'
      JOIN LATERAL (
        SELECT x.amount, x.currency FROM offer_price_history x
         WHERE x.offer_id = h.offer_id AND (x.date, x.created_at) < (h.date, h.created_at)
         ORDER BY x.date DESC, x.created_at DESC LIMIT 1
      ) b ON b.amount <> h.amount OR b.currency <> h.currency
     WHERE h.date >= ${since}::date`;
  return rows.map((r) => r.id);
}

/** Los nuestros primero; dentro, los más recientes. `total` y `ours` cuentan todos. */
export async function priceChanges(tx: TenantTx, filter: { runId: string } | { since: string }, opts: { limit: number; onlyOurs?: boolean }) {
  const rows = await tx.$queryRaw<Row[]>`
    WITH changes AS MATERIALIZED (
      SELECT h.offer_id, o.title, c.id AS competitor_id, c.name AS competitor, p.id AS product_id, p.name AS product,
             b.amount AS before_amount, b.currency AS before_currency, b.amount_usd AS before_usd, h.amount, h.currency, h.amount_usd, h.date, h.created_at
        FROM offer_price_history h
        JOIN offer o ON o.id = h.offer_id AND o.archived_at IS NULL AND o.kind = 'OFERTA'
        LEFT JOIN competitor c ON c.id = o.competitor_id
        JOIN LATERAL (
          SELECT x.amount, x.currency, x.amount_usd FROM offer_price_history x
           WHERE x.offer_id = h.offer_id AND (x.date, x.created_at) < (h.date, h.created_at)
           ORDER BY x.date DESC, x.created_at DESC LIMIT 1
        ) b ON b.amount <> h.amount OR b.currency <> h.currency
        LEFT JOIN LATERAL (
          SELECT t.id, t.name FROM offer_product_match m JOIN tenant_product t ON t.master_product_id = m.master_product_id AND t.archived_at IS NULL
           WHERE m.offer_id = h.offer_id AND m.status = 'CONFIRMADO' ORDER BY t.created_at, t.id LIMIT 1
        ) p ON true
       WHERE ${'runId' in filter ? Prisma.sql`h.run_id = ${filter.runId}::uuid` : Prisma.sql`h.date >= ${filter.since}::date`}
         ${opts.onlyOurs ? Prisma.sql`AND p.id IS NOT NULL` : Prisma.empty}
    )
    SELECT offer_id::text, title, competitor_id::text, competitor, product_id::text, product, before_amount::text, before_currency::text, before_usd::text,
           amount::text, currency::text, amount_usd::text, to_char(date, 'YYYY-MM-DD') AS day, count(*) OVER () AS total, count(product_id) OVER () AS ours
      FROM changes ORDER BY (product_id IS NULL), date DESC, created_at DESC, offer_id LIMIT ${opts.limit}`;
  const items = rows.map((r): PriceChange => {
    const [from, to] = [r.before_currency.trim(), r.currency.trim()];
    return {
      offerId: r.offer_id,
      offerTitle: r.title,
      competitor: r.competitor_id ? { id: r.competitor_id, name: r.competitor! } : null,
      product: r.product_id ? { id: r.product_id, name: r.product! } : null,
      before: { amount: r.before_amount, currency: from },
      after: { amount: r.amount, currency: to },
      changePct: changePct({ amount: r.before_amount, currency: from, usd: r.before_usd }, { amount: r.amount, currency: to, usd: r.amount_usd }),
      date: r.day,
    };
  });
  return { total: Number(rows[0]?.total ?? 0), ours: Number(rows[0]?.ours ?? 0), items };
}
