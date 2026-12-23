// Avisos del mercado para toda la empresa. Los ve quien tiene el permiso de lo que
// cuentan (notice-audience.ts). Los nombres vienen de webs ajenas: son datos.
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { priceChanges, type PriceChange } from '../summary/price-changes.js';
import { raiseNotice } from './grouped-notice.js';

/** Productos con aviso propio por lectura; el resto va en uno solo. */
export const MAX_PRICE_NOTICES = 10;
const SCANNED = 500;

const clip = (s: string, max = 120) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** 130.0000 → 130; 0.0500 → 0.05. */
const money = (p: { amount: string; currency: string }) => `${p.amount.includes('.') ? p.amount.replace(/\.?0+$/, '') : p.amount} ${p.currency}`;
const change = (c: PriceChange) =>
  `${clip(c.competitor?.name ?? c.offerTitle)}: de ${money(c.before)} a ${money(c.after)}${c.changePct === null ? '' : ` (${c.changePct > 0 ? '+' : ''}${c.changePct} %)`}`;

/** Una lectura cambió el precio de ofertas emparejadas con productos nuestros. */
export async function priceNotices(tx: TenantTx, tenantId: string, runId: string): Promise<number> {
  const { items } = await priceChanges(tx, { runId }, { limit: SCANNED, onlyOurs: true });
  const byProduct = new Map<string, PriceChange[]>();
  for (const c of items) byProduct.set(c.product!.id, [...(byProduct.get(c.product!.id) ?? []), c]);
  // Primero los que más se mueven.
  const size = (list: PriceChange[]) => Math.max(...list.map((c) => Math.abs(c.changePct ?? 0)));
  const products = [...byProduct].sort(([, a], [, b]) => size(b) - size(a));
  const company = { tenantId, userId: null };
  for (const [id, list] of products.slice(0, MAX_PRICE_NOTICES)) {
    await raiseNotice(tx, company, {
      kind: 'PRICE_CHANGED',
      title: `Cambió el precio de «${clip(list[0].product!.name)}» en la competencia`,
      body: `${list.slice(0, 3).map(change).join(' · ')}${list.length > 3 ? ` · y ${list.length - 3} más` : ''}`,
      link: `/products/${id}`,
      entityType: 'tenant_product',
      entityId: id,
      groupKey: `price:${id}`,
    });
  }
  const rest = products.length - MAX_PRICE_NOTICES;
  if (rest > 0) {
    await raiseNotice(tx, company, {
      kind: 'PRICE_CHANGED',
      title: `Cambió el precio de ${rest} productos más en la competencia`,
      link: '/offers?changed=7',
      groupKey: 'price:more',
    });
  }
  return products.length;
}

/**
 * Una receta espera que una persona la apruebe. La llama S8-A al proponer su activación,
 * en la misma transacción. Repetirla para el mismo canal actualiza el aviso.
 */
export async function recipeNotice(tx: TenantTx, tenantId: string, strategyId: string): Promise<void> {
  const recipe = await tx.strategy.findFirst({ where: { id: strategyId, archivedAt: null }, select: { version: true, channel: { select: { id: true, name: true } } } });
  if (!recipe) return;
  await raiseNotice(tx, { tenantId, userId: null }, {
    kind: 'RECIPE_PENDING',
    title: `La receta de «${clip(recipe.channel.name)}» espera aprobación`,
    body: `Versión ${recipe.version}. Mira la muestra antes de aprobarla: hasta entonces el canal no la usa.`,
    link: `/collection/${recipe.channel.id}?tab=recipe`,
    entityType: 'strategy',
    entityId: strategyId,
    groupKey: `recipe:${recipe.channel.id}`,
  });
}
