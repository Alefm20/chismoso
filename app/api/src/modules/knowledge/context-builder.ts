import { Injectable } from '@nestjs/common';
import type { KnowledgeStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { PERSON_KEY } from './knowledge.catalog.js';

// Presupuesto del bloque de memoria (~2k tokens). Cada sección tiene su
// tope para que ninguna se coma a las demás.
export const MEMORY_BUDGET_CHARS = 8000;
const LABEL_MAX = 160;

const PROFILE_TYPES = ['Technology', 'Skill', 'Experience', 'Education', 'Language', 'Project', 'Achievement'];
const PREFERENCE_TYPES = ['Preference', 'Exclusion', 'Goal'];
const USABLE: KnowledgeStatus[] = ['CONFIRMED'];
const TENTATIVE: KnowledgeStatus[] = ['INFERRED', 'PENDING'];

// Cualquier variante de la etiqueta del bloque (</memoria >, < /memoria>…).
export const MEMORY_TAG = /<\s*\/?\s*memoria\s*>/gi;

// Las etiquetas vienen de datos (nombres de empresa, texto del CV, webs):
// una línea, sin marcas que puedan cerrar el bloque <memoria>.
export function clean(text: string, max = LABEL_MAX): string {
  const one = text.replace(/[\r\n\t]+/g, ' ').replace(MEMORY_TAG, '').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

export interface BuiltContext {
  text: string;
  nodeIds: string[];
  empty: boolean;
}

/**
 * Context Builder (S5): convierte el cerebro en un bloque compacto para el
 * prompt. Prioriza lo confirmado, marca lo tentativo como tal y nunca incluye
 * lo rechazado ni lo obsoleto. No depende de --resume (CA6).
 */
@Injectable()
export class ContextBuilder {
  constructor(private readonly prisma: PrismaService) {}

  async build(opts: { focus?: string; budget?: number } = {}): Promise<BuiltContext> {
    const budget = opts.budget ?? MEMORY_BUDGET_CHARS;
    const me = await this.prisma.knowledgeNode.findUnique({
      where: { type_key: { type: 'Person', key: PERSON_KEY } },
      select: { id: true },
    });
    const nodeIds: string[] = [];
    const sections: string[] = [];

    const fromMe = (types: string[], statuses: KnowledgeStatus[], take: number) =>
      me
        ? this.prisma.knowledgeEdge.findMany({
            where: { fromId: me.id, status: { in: statuses }, to: { type: { in: types }, status: { in: statuses } } },
            include: { to: { select: { id: true, type: true, label: true, status: true } } },
            orderBy: { updatedAt: 'desc' },
            take,
          })
        : Promise.resolve([]);

    const [profile, prefs, tentative, searches, applications, learnings] = await Promise.all([
      fromMe(PROFILE_TYPES, USABLE, 60),
      fromMe(PREFERENCE_TYPES, USABLE, 30),
      fromMe([...PREFERENCE_TYPES, ...PROFILE_TYPES], TENTATIVE, 10),
      this.prisma.knowledgeNode.findMany({
        where: { type: 'Search', status: 'CONFIRMED' },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        include: {
          outgoing: {
            where: { relation: 'RAN' },
            include: { to: { select: { label: true, updatedAt: true } } },
            orderBy: { updatedAt: 'desc' },
            take: 3,
          },
        },
      }),
      this.prisma.knowledgeNode.findMany({
        where: { type: 'Application', status: 'CONFIRMED' },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        select: { id: true, label: true, value: true },
      }),
      this.prisma.knowledgeNode.findMany({
        where: { type: 'Learning', status: 'CONFIRMED' },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        select: { id: true, label: true },
      }),
    ]);

    const section = (title: string, lines: string[], cap: number) => {
      if (!lines.length) return;
      let body = '';
      for (const l of lines) {
        if (body.length + l.length + 1 > cap) break;
        body += `${l}\n`;
      }
      if (body) sections.push(`### ${title}\n${body.trimEnd()}`);
    };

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
      'Búsquedas recientes',
      searches.map((s) => {
        nodeIds.push(s.id);
        const runs = s.outgoing.map((r) => clean(r.to.label, 60)).join('; ');
        return `- ${clean(s.label)}${runs ? ` → ${runs}` : ''}`;
      }),
      budget * 0.15,
    );

    section(
      'Candidaturas',
      applications.map((a) => {
        nodeIds.push(a.id);
        const stage = (a.value as { stage?: string } | null)?.stage;
        return `- ${clean(a.label)}${stage ? ` (${stage})` : ''}`;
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
      const focus = await this.prisma.knowledgeNode.findMany({
        where: { label: { contains: opts.focus, mode: 'insensitive' }, status: { in: [...USABLE, ...TENTATIVE] } },
        take: 10,
        include: {
          outgoing: { where: { status: { in: USABLE } }, include: { to: { select: { label: true } } }, take: 5 },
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

    const text = sections.join('\n\n');
    return { text: text.slice(0, budget), nodeIds: [...new Set(nodeIds)], empty: sections.length === 0 };
  }
}
