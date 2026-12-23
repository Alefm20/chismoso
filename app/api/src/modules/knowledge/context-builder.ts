import { maskPhones } from '../market/phone-mask.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { KnowledgeStatus } from '../../generated/prisma/enums.js';
import type { Viewer } from '../../core/context/identity.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { TENTATIVE, visibleNodes, visibleRelations } from './visibility.js';
import { PERSON_KEY } from './knowledge.catalog.js';
import { masterKey, productKey } from './market-graph.js';
import type { Screen } from './screen.js';

// Presupuesto del bloque de memoria (~2k tokens). Cada sección tiene su
// tope para que ninguna se coma a las demás.
export const MEMORY_BUDGET_CHARS = 8000;
const LABEL_MAX = 160;
const SCREEN_TITLE = 'Lo que la persona está viendo';

const PROFILE_TYPES = ['Technology', 'Skill', 'Language'];
const PREFERENCE_TYPES = ['Preference', 'Exclusion', 'Goal'];
const USABLE: KnowledgeStatus[] = ['CONFIRMED'];

// Cualquier variante de la etiqueta del bloque (</memoria >, < /memoria>…).
export const MEMORY_TAG = /<\s*\/?\s*memoria\s*>/gi;

// Las etiquetas vienen de datos (mensajes, planes, webs):
// una línea, sin marcas que puedan cerrar el bloque <memoria>.
export function clean(text: string, max = LABEL_MAX): string {
  const one = text.replace(/[\r\n\t]+/g, ' ').replace(MEMORY_TAG, '').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** Día de un cambio de precio. */
const day = (value: unknown) => String((value as { dia?: string } | null)?.dia ?? '');

export interface BuiltContext {
  text: string;
  nodeIds: string[];
  empty: boolean;
}

/**
 * Context Builder (S5): convierte el cerebro en un bloque compacto para el
 * prompt. Prioriza lo confirmado, marca lo tentativo como tal y nunca incluye
 * lo rechazado ni lo obsoleto, ni lo que propuso el asistente de otra persona y
 * nadie ha confirmado. No depende de --resume (CA6).
 */
@Injectable()
export class ContextBuilder {
  constructor(private readonly db: TenantDb) {}

  /** Para el chat de `who`. `screen`: 404 si la competencia o el producto no existen en su empresa o no puede verlos. */
  async build(who: Viewer, opts: { focus?: string; budget?: number; screen?: Screen } = {}): Promise<BuiltContext> {
    return this.db.run(who.tenantId, (tx) => this.compose(tx, who, opts));
  }

  /** Solo lo que tiene delante, para cuando cambia de pantalla a mitad de una conversación. */
  async forScreen(who: Viewer, screen: Screen): Promise<string> {
    return this.db.run(who.tenantId, async (tx) => `### ${SCREEN_TITLE}\n${(await this.screenLines(tx, who, screen)).lines.join('\n')}`.slice(0, MEMORY_BUDGET_CHARS));
  }

  /**
   * La competencia y el producto que se están viendo. Existencia y permiso se miran en su
   * tabla (el cerebro va unos segundos por detrás); lo demás sale del cerebro.
   */
  private async screenLines(tx: TenantTx, who: Viewer, screen: Screen): Promise<{ lines: string[]; nodeIds: string[] }> {
    const lines: string[] = [];
    const nodeIds: string[] = [];
    const { tenantId } = who;
    const visible = visibleNodes(who, { chat: true });
    const usable = { status: 'CONFIRMED' as const };
    const remembers = who.permissions.has('cerebro.ver');
    // Vecinos de un nodo por una relación, del más reciente al más antiguo.
    const near = async (type: string, keys: string[], relation: string, side: 'from' | 'to', other: string) => {
      if (!remembers || !keys.length) return [];
      const self = { tenantId, type, key: { in: keys }, status: { notIn: ['REJECTED' as const, 'OBSOLETE' as const] } };
      const far = { type: other, ...usable, ...visible };
      const rows = await tx.knowledgeEdge.findMany({
        where: { AND: [{ relation }, visibleRelations(who)], ...usable, ...(side === 'from' ? { from: self, to: far } : { to: self, from: far }) },
        include: { from: { select: { id: true, label: true, value: true } }, to: { select: { id: true, label: true, value: true } } },
      });
      const nodes = [...new Map(rows.map((r) => (side === 'from' ? r.to : r.from)).map((n) => [n.id, n])).values()];
      return nodes.sort((a, b) => day(b.value).localeCompare(day(a.value)) || a.label.localeCompare(b.label));
    };
    const list = (title: string, nodes: { id: string; label: string; value: unknown }[], take: number) => {
      if (!nodes.length) return;
      nodeIds.push(...nodes.slice(0, take).map((n) => n.id));
      lines.push(`  - ${title} (${nodes.length}): ${nodes.slice(0, take).map((n) => clean(n.label, 100)).join('; ')}`);
    };

    if (screen.competitorId) {
      const c = who.permissions.has('competidores.ver')
        ? await tx.competitor.findFirst({ where: { id: screen.competitorId, tenantId }, select: { id: true, name: true } })
        : null;
      if (!c) throw new NotFoundException('competencia no encontrada');
      lines.push(`- Competencia: ${clean(maskPhones(c.name))} (competitorId ${c.id})`);
      list('Ofrece', await near('COMPETITOR', [c.id], 'OFFERS', 'from', 'PRODUCT'), 10);
      list('Categorías', await near('COMPETITOR', [c.id], 'OFFERS', 'from', 'CATEGORY'), 10);
      list('Últimos cambios de precio', await near('COMPETITOR', [c.id], 'DERIVED_FROM', 'to', 'PRICE_EVENT'), 5);
    }
    if (screen.productId) {
      const p = who.permissions.has('catalogo.ver')
        ? await tx.tenantProduct.findFirst({ where: { id: screen.productId, tenantId }, select: { id: true, name: true, sku: true, masterProductId: true } })
        : null;
      if (!p) throw new NotFoundException('producto no encontrado');
      lines.push(`- Producto nuestro: ${clean(maskPhones(p.name))}, SKU ${clean(maskPhones(p.sku, 'reference'), 60)} (productId ${p.id})`);
      const market = p.masterProductId ? [masterKey(p.masterProductId)] : [];
      list('Lo ofrece', await near('PRODUCT', market, 'OFFERS', 'to', 'COMPETITOR'), 10);
      list('Últimos cambios de precio', await near('PRODUCT', [productKey(p.id), ...market], 'CHANGED_PRICE', 'to', 'PRICE_EVENT'), 5);
    }
    return { lines, nodeIds };
  }

  private async compose(tx: TenantTx, who: Viewer, opts: { focus?: string; budget?: number; screen?: Screen }): Promise<BuiltContext> {
    const { tenantId } = who;
    const visible = visibleNodes(who, { chat: true });
    const budget = opts.budget ?? MEMORY_BUDGET_CHARS;
    const me = await tx.knowledgeNode.findUnique({
      where: { tenantId_type_key: { tenantId, type: 'Person', key: PERSON_KEY } },
      select: { id: true },
    });
    const nodeIds: string[] = [];
    const sections: string[] = [];

    const fromMe = (types: string[], statuses: KnowledgeStatus[], take: number) =>
      me
        ? tx.knowledgeEdge.findMany({
            where: { fromId: me.id, status: { in: statuses }, to: { type: { in: types }, status: { in: statuses }, ...visible } },
            include: { to: { select: { id: true, type: true, label: true, status: true } } },
            orderBy: { updatedAt: 'desc' },
            take,
          })
        : Promise.resolve([]);

    // Una transacción es una sola conexión: de una en una.
    const profile = await fromMe(PROFILE_TYPES, USABLE, 60);
    const prefs = await fromMe(PREFERENCE_TYPES, USABLE, 30);
    const tentative = await fromMe([...PREFERENCE_TYPES, ...PROFILE_TYPES], TENTATIVE, 10);
    const learnings = await tx.knowledgeNode.findMany({
      where: { type: 'Learning', status: 'CONFIRMED', ...visible },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: { id: true, label: true },
    });

    const section = (title: string, lines: string[], cap: number) => {
      if (!lines.length) return;
      let body = '';
      for (const l of lines) {
        if (body.length + l.length + 1 > cap) break;
        body += `${l}\n`;
      }
      if (body) sections.push(`### ${title}\n${body.trimEnd()}`);
    };

    if (opts.screen) {
      const screen = await this.screenLines(tx, who, opts.screen);
      nodeIds.push(...screen.nodeIds);
      section(SCREEN_TITLE, screen.lines, budget * 0.25);
    }

    const byType = new Map<string, string[]>();
    for (const e of profile) {
      nodeIds.push(e.to.id);
      byType.set(e.to.type, [...(byType.get(e.to.type) ?? []), clean(e.to.label)]);
    }
    const profileLines: string[] = [];
    const tech = byType.get('Technology');
    if (tech) profileLines.push(`- Tecnologías: ${tech.join(', ')}`);
    for (const t of PROFILE_TYPES.filter((x) => x !== 'Technology')) {
      for (const l of byType.get(t) ?? []) profileLines.push(`- ${t}: ${l}`);
    }
    section('Perfil confirmado', profileLines, budget * 0.35);

    section(
      'Preferencias y objetivos confirmados',
      prefs.map((e) => {
        nodeIds.push(e.to.id);
        const verb = e.to.type === 'Exclusion' || e.relation === 'EXCLUDES' ? 'Evitar' : e.to.type === 'Goal' ? 'Objetivo' : 'Prefiere';
        return `- ${verb}: ${clean(e.to.label)}`;
      }),
      budget * 0.2,
    );

    section(
      'Sin confirmar (no lo uses como hecho; pregunta si importa)',
      tentative.map((e) => {
        nodeIds.push(e.to.id);
        return `- ${e.to.type}: ${clean(e.to.label)}`;
      }),
      budget * 0.1,
    );

    section(
      'Aprendizajes',
      learnings.map((l) => {
        nodeIds.push(l.id);
        return `- ${clean(l.label)}`;
      }),
      budget * 0.1,
    );

    if (opts.focus) {
      const focus = await tx.knowledgeNode.findMany({
        where: { label: { contains: opts.focus, mode: 'insensitive' }, status: { in: [...USABLE, ...TENTATIVE] }, ...visible },
        take: 10,
        include: {
          outgoing: { where: { status: { in: USABLE }, to: visible, ...visibleRelations(who) }, include: { to: { select: { label: true } } }, take: 5 },
        },
      });
      section(
        `Relacionado con «${clean(opts.focus, 60)}»`,
        focus.map((n) => {
          nodeIds.push(n.id);
          const rel = n.outgoing.map((e) => `${e.relation} ${clean(e.to.label, 60)}`).join('; ');
          const mark = n.status === 'CONFIRMED' ? '' : ' [sin confirmar]';
          return `- ${n.type}: ${clean(n.label)}${mark}${rel ? ` → ${rel}` : ''}`;
        }),
        budget * 0.15,
      );
    }

    // Lo último, porque es lo primero que se recorta si no cabe.
    const market = async (type: string, take: number) =>
      tx.knowledgeNode.findMany({ where: { tenantId, type, status: 'CONFIRMED', ...visible }, orderBy: [{ validFrom: 'desc' }, { label: 'asc' }], take, select: { id: true, label: true, value: true } });
    const competitors = await market('COMPETITOR', 40);
    nodeIds.push(...competitors.map((n) => n.id));
    section('Competencia registrada', competitors.map((n) => `- ${clean(n.label, 80)}`), budget * 0.1);
    const prices = await market('PRICE_EVENT', 8);
    nodeIds.push(...prices.map((n) => n.id));
    section('Últimos cambios de precio (lo que se ofrece, no lo que se vende)', prices.map((n) => `- ${day(n.value)}: ${clean(n.label)}`), budget * 0.15);

    const text = sections.join('\n\n');
    return { text: text.slice(0, budget), nodeIds: [...new Set(nodeIds)], empty: sections.length === 0 };
  }
}
