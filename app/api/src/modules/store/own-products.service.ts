// Los productos de la tienda son los nuestros: al terminar una lectura, lo que no está
// unido se crea en Productos, salvo los combos. Si se parece a uno que ya teníamos no se
// decide solo: queda pendiente de una persona. No hay columna para eso: la pregunta, la
// separación y de qué artículo salió cada producto se leen de la auditoría, que no se borra.
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService, type RecordAuditEventInput } from '../../core/audit/audit.service.js';
import type { Who } from '../../core/context/identity.js';
import { conflict, notFound, unprocessable } from '../../core/errors/app-error.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { cleanSku } from '../catalog/catalog.schemas.js';
import { lockCatalog } from '../catalog/catalog.service.js';
import { createNameMatcher } from './similar-names.js';

/** El acto de separar: quien lo hizo no quiere que la lectura lo vuelva a unir ni a crear. */
export const UNLINK_ACTION = 'tienda.separar';
/** Se parece a uno nuestro: la lectura pregunta, una sola vez. */
const ASK_ACTION = 'tienda.pendiente';
export const CREATE_ACTION = 'tienda.producto.crear';
const NAME_ACTION = 'tienda.producto.nombre';
const SKU_ACTION = 'tienda.producto.sku';

const MAX_SKU = 64;
const MAX_NAME = 300;
const COMBO = 'combo:';

export interface SyncedRun extends Who {
  connectionId: string;
  startedAt: Date;
}
export type PendingProduct = { id: string; sku: string; name: string; archived: boolean };

type StoreRow = { id: string; externalId: string; sku: string | null; name: string; lastSeenAt: Date; tenantProductId: string | null };
type OwnRow = { id: string; sku: string; name: string; archivedAt: Date | null };

const storeSelect = { id: true, externalId: true, sku: true, name: true, lastSeenAt: true, tenantProductId: true } as const;
const keyOf = (sku: string) => cleanSku(sku).toUpperCase();
const nameOf = (row: StoreRow) => row.name.slice(0, MAX_NAME).trim();
/** El que lleva mientras no se sepa el de la tienda, o si allí está repetido. */
const ownSku = (externalId: string) => `TIODOMIN-${externalId.slice(externalId.indexOf(':') + 1)}`.slice(0, MAX_SKU - 4);

/** Con «-2» detrás si el primero estaba ocupado. */
const isOwnSku = (sku: string, { externalId }: StoreRow) => sku.startsWith(ownSku(externalId)) && /^(-\d+)?$/.test(sku.slice(ownSku(externalId).length));

/** Qué sku puede llevar cada artículo, sabiendo los de la tienda y los nuestros. */
class Skus {
  private readonly inStore = new Map<string, number>();
  private readonly taken: Set<string>;

  constructor(store: { sku: string | null }[], ours: { sku: string }[]) {
    for (const { sku } of store) if (sku) this.inStore.set(keyOf(sku), (this.inStore.get(keyOf(sku)) ?? 0) + 1);
    this.taken = new Set(ours.map((p) => p.sku.toUpperCase()));
  }

  /** El de la tienda, si vale, no se repite allí y no lo tiene otro producto nuestro. */
  real({ sku }: { sku: string | null }): string | null {
    const value = sku ? cleanSku(sku) : '';
    if (!value || value.length > MAX_SKU || this.inStore.get(keyOf(value)) !== 1 || this.taken.has(value.toUpperCase())) return null;
    return value;
  }

  take(row: { externalId: string; sku: string | null }): string {
    const base = ownSku(row.externalId);
    let sku = this.real(row) ?? base;
    for (let n = 2; this.taken.has(sku.toUpperCase()); n++) sku = `${base}-${n}`;
    this.taken.add(sku.toUpperCase());
    return sku;
  }
}

@Injectable()
export class OwnProductsService {
  constructor(private readonly audit: AuditService) {}

  /** Nadie da de alta un producto mientras tanto. Antes que cualquier otro bloqueo de la lectura. */
  lock(tx: TenantTx, tenantId: string): Promise<void> {
    return lockCatalog(tx, `sku:${tenantId}`);
  }

  /** Con el catálogo bloqueado. `complete`: se leyó todo lo que publica la tienda. */
  async sync(tx: TenantTx, run: SyncedRun, complete: boolean) {
    // Que nadie una a mano, entretanto, lo que se va a crear.
    await tx.$queryRaw`SELECT id FROM store_product WHERE connection_id = ${run.connectionId}::uuid AND tenant_product_id IS NULL FOR UPDATE`;
    const store: StoreRow[] = await tx.storeProduct.findMany({ where: { connectionId: run.connectionId }, select: storeSelect, orderBy: [{ firstSeenAt: 'asc' }, { externalId: 'asc' }] });
    const ours: OwnRow[] = await tx.tenantProduct.findMany({ where: { tenantId: run.tenantId }, select: { id: true, sku: true, name: true, archivedAt: true }, orderBy: { sku: 'asc' } });
    const linked = await this.linkBySku(tx, run, store, ours);
    const skus = new Skus(store, ours);
    const changed = await this.follow(tx, run, store, ours, skus);
    const added = await this.add(tx, run, store, ours, skus, complete);
    return { linked, ...changed, ...added };
  }

  /**
   * Une por sku lo que aún no está unido. Un sku es el mismo aunque cambien sus
   * mayúsculas, como en el catálogo. Si está repetido, en la tienda o en el catálogo, o si
   * una persona lo separó, no se decide solo. Nunca toca una unión que ya existe.
   */
  private async linkBySku(tx: TenantTx, run: SyncedRun, store: StoreRow[], ours: OwnRow[]) {
    const once = <T extends { sku: string | null }>(rows: T[]) => {
      const found = new Map<string, T | null>();
      for (const row of rows) if (row.sku) found.set(keyOf(row.sku), found.has(keyOf(row.sku)) ? null : row);
      return found;
    };
    const active = once(ours.filter((p) => !p.archivedAt));
    const possible = [...once(store)].flatMap(([key, row]) => {
      const product = active.get(key);
      return row && product && row.tenantProductId === null ? [{ row, product }] : [];
    });
    const separated = await this.actedOn(tx, run, possible.map(({ row }) => row.id), [UNLINK_ACTION]);
    const links = possible.filter(({ row }) => !separated.has(row.id));
    for (const { row, product } of links) row.tenantProductId = product.id;
    await this.link(tx, links.map(({ row }) => row));
    return links.map(({ row, product }) => ({ storeProductId: row.id, productId: product.id }));
  }

  private async link(tx: TenantTx, rows: StoreRow[]) {
    if (rows.length === 0) return;
    await tx.$executeRaw`
      UPDATE store_product s SET tenant_product_id = v.product, updated_at = timezone('UTC', now())
        FROM unnest(${rows.map((r) => r.id)}::uuid[], ${rows.map((r) => r.tenantProductId)}::uuid[]) AS v(id, product)
       WHERE s.id = v.id`;
  }

  /** De esos artículos, los que tienen alguno de esos actos en su auditoría. */
  private async actedOn(tx: TenantTx, run: SyncedRun, ids: string[], actions: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const events = await tx.auditEvent.findMany({ where: { tenantId: run.tenantId, entityType: 'store_product', entityId: { in: ids }, action: { in: actions } }, select: { entityId: true } });
    return new Set(events.map((e) => e.entityId));
  }

  /**
   * Los creados desde la tienda siguen su nombre, mientras no lo cambie una persona, y
   * cambian el sku propio por el de la tienda cuando se sabe. Un sku escrito a mano o que
   * ya vino de la tienda no se toca nunca.
   */
  private async follow(tx: TenantTx, run: SyncedRun, store: StoreRow[], ours: OwnRow[], skus: Skus) {
    const byId = new Map(ours.map((p) => [p.id, p]));
    const possible = store.filter((row) => {
      const p = row.tenantProductId && byId.get(row.tenantProductId);
      return p && !p.archivedAt && (p.name !== nameOf(row) || (isOwnSku(p.sku, row) && skus.real(row) !== null));
    });
    if (possible.length === 0) return { renamed: 0, reSku: 0 };
    const ids = possible.map((row) => row.tenantProductId!);
    // El que alguien está editando ahora se deja para la próxima lectura.
    const free = new Map(
      (await tx.$queryRaw<{ id: string; sku: string; name: string }[]>`SELECT id, sku, name FROM tenant_product WHERE id = ANY(${ids}::uuid[]) AND archived_at IS NULL FOR UPDATE SKIP LOCKED`).map((p) => [p.id, p]),
    );
    const history = await tx.auditEvent.findMany({
      where: { tenantId: run.tenantId, entityType: 'tenant_product', entityId: { in: ids } },
      select: { entityId: true, actorType: true, action: true, before: true, after: true },
    });
    const createdFrom = new Map<string, unknown>();
    const renamedByPerson = new Set<string>();
    for (const e of history) {
      const [before, after] = [e.before, e.after] as ({ name?: unknown; storeProductId?: unknown } | null)[];
      if (e.action === CREATE_ACTION) createdFrom.set(e.entityId, after?.storeProductId);
      else if (e.actorType !== 'SYSTEM' && before?.name !== undefined && after?.name !== undefined && before.name !== after.name) renamedByPerson.add(e.entityId);
    }

    const updates: { id: string; name: string; sku: string }[] = [];
    const events: RecordAuditEventInput[] = [];
    const counts = { renamed: 0, reSku: 0 };
    for (const row of possible) {
      const p = free.get(row.tenantProductId!);
      if (!p || createdFrom.get(p.id) !== row.id) continue;
      const name = renamedByPerson.has(p.id) || !nameOf(row) ? p.name : nameOf(row);
      const sku = isOwnSku(p.sku, row) && skus.real(row) !== null ? skus.take(row) : p.sku;
      if (name !== p.name) {
        counts.renamed++;
        events.push(this.event(run, NAME_ACTION, 'tenant_product', p.id, { name }, { name: p.name }));
      }
      if (sku !== p.sku) {
        counts.reSku++;
        events.push(this.event(run, SKU_ACTION, 'tenant_product', p.id, { sku }, { sku: p.sku }));
      }
      if (name !== p.name || sku !== p.sku) updates.push({ id: p.id, name, sku });
    }
    if (updates.length === 0) return counts;
    await tx.$executeRaw`
      UPDATE tenant_product p SET name = v.name, sku = v.sku, updated_at = timezone('UTC', now())
        FROM unnest(${updates.map((u) => u.id)}::uuid[], ${updates.map((u) => u.name)}::text[], ${updates.map((u) => u.sku)}::text[]) AS v(id, name, sku)
       WHERE p.id = v.id`;
    await this.audit.recordMany(events, tx);
    return counts;
  }

  /** Crea lo visto en esta lectura que no está unido, o lo deja pendiente. */
  private async add(tx: TenantTx, run: SyncedRun, store: StoreRow[], ours: OwnRow[], skus: Skus, complete: boolean) {
    const seen = (row: StoreRow) => row.lastSeenAt >= run.startedAt;
    const loose = store.filter((row) => row.tenantProductId === null && !row.externalId.startsWith(COMBO) && seen(row));
    if (loose.length === 0) return { created: 0, asked: 0 };
    const decided = await this.actedOn(tx, run, loose.map((row) => row.id), [UNLINK_ACTION, ASK_ACTION]);
    const linked = new Set<string>();
    const linkedAndSeen = new Set<string>();
    for (const row of store) {
      if (row.tenantProductId) linked.add(row.tenantProductId);
      if (row.tenantProductId && seen(row)) linkedAndSeen.add(row.tenantProductId);
    }
    // El artículo de uno nuestro que ya no se ve puede haber vuelto con otro id. Por el
    // nombre solo se mira si la lectura fue entera: en una parcial faltan muchos.
    const bySku = new Map(ours.map((p) => [keyOf(p.sku), p]));
    const byName = createNameMatcher(ours.filter((p) => !(complete ? linkedAndSeen : linked).has(p.id)));

    const created: Prisma.TenantProductCreateManyInput[] = [];
    const links: StoreRow[] = [];
    const events: RecordAuditEventInput[] = [];
    let asked = 0;
    for (const row of loose) {
      if (decided.has(row.id) || !nameOf(row)) continue;
      const same = row.sku ? bySku.get(keyOf(row.sku)) : undefined;
      if (same?.archivedAt) continue;
      const candidate = same && !linkedAndSeen.has(same.id) ? same : byName(row.name);
      if (candidate) {
        asked++;
        events.push(this.event(run, ASK_ACTION, 'store_product', row.id, { productId: candidate.id }));
        continue;
      }
      const product = { id: randomUUID(), tenantId: run.tenantId, sku: skus.take(row), name: nameOf(row) };
      created.push(product);
      links.push({ ...row, tenantProductId: product.id });
      events.push(this.event(run, CREATE_ACTION, 'tenant_product', product.id, { sku: product.sku, name: product.name, storeProductId: row.id }));
    }
    if (created.length > 0) {
      await tx.tenantProduct.createMany({ data: created });
      await this.link(tx, links);
    }
    await this.audit.recordMany(events, tx);
    return { created: created.length, asked };
  }

  private event(run: SyncedRun, action: string, entityType: string, entityId: string, after: Prisma.InputJsonObject, before?: Prisma.InputJsonObject): RecordAuditEventInput {
    return { tenantId: run.tenantId, userId: run.userId, actorType: 'SYSTEM', actorId: 'store_sync', action, entityType, entityId, before, after };
  }

  // ---------- Lo que decide una persona ----------

  /** «Es otro»: lo crea y lo une. Quien llama deja la auditoría, con la persona. */
  async createFrom(tx: TenantTx, tenantId: string, storeProductId: string) {
    await this.lock(tx, tenantId);
    await tx.$queryRaw`SELECT id FROM store_product WHERE id = ${storeProductId}::uuid FOR UPDATE`;
    const row = await tx.storeProduct.findFirst({ where: { id: storeProductId }, select: { ...storeSelect, connectionId: true } });
    if (!row) throw notFound('Producto de la tienda no encontrado');
    if (row.externalId.startsWith(COMBO)) throw unprocessable('STORE_COMBO', 'Los combos de la tienda no se crean como productos');
    if (row.tenantProductId) throw conflict('STORE_PRODUCT_LINKED', 'Ese producto de la tienda ya está unido a uno de los tuyos');
    const store = await tx.storeProduct.findMany({ where: { connectionId: row.connectionId }, select: { sku: true } });
    const ours = await tx.tenantProduct.findMany({ where: { tenantId }, select: { sku: true } });
    const product = await tx.tenantProduct.create({ data: { tenantId, sku: new Skus(store, ours).take(row), name: nameOf(row) || row.externalId }, select: { id: true, sku: true, name: true } });
    await tx.storeProduct.update({ where: { id: row.id }, data: { tenantProductId: product.id } });
    return product;
  }

  /** Los que esperan respuesta, con el producto nuestro al que se parecen. */
  async pending(tx: TenantTx, connectionId: string): Promise<Map<string, PendingProduct>> {
    const rows = await tx.$queryRaw<(PendingProduct & { storeProductId: string })[]>`
      SELECT DISTINCT ON (s.id) s.id AS "storeProductId", p.id, p.sku, p.name, p.archived_at IS NOT NULL AS archived
        FROM store_product s
        JOIN audit_event e ON e.tenant_id = s.tenant_id AND e."entityType" = 'store_product' AND e."entityId" = s.id::text AND e.action = ${ASK_ACTION}
        JOIN tenant_product p ON p.id = (e.after->>'productId')::uuid
       WHERE s.connection_id = ${connectionId}::uuid AND s.tenant_product_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM audit_event u
            WHERE u.tenant_id = s.tenant_id AND u."entityType" = 'store_product' AND u."entityId" = s.id::text AND u.action = ${UNLINK_ACTION})
       ORDER BY s.id, e."occurredAt" DESC`;
    return new Map(rows.map(({ storeProductId, ...product }) => [storeProductId, product]));
  }
}
