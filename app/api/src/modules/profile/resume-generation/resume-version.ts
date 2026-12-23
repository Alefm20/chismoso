import { z } from 'zod';
import { fold } from './resume-content.js';
import type { MasterSection, ResumeMasterContent } from './resume-master.js';

// Versión del CV: una selección ordenada del maestro, por id. El único texto que
// aporta el modelo es el título y los párrafos de UNA sección de texto; el plan
// explica las decisiones y no se imprime.
export const VERSION_TEMPLATE = 'mi-diseno';

const line = (max = 200) => z.string().trim().min(1).max(max);
const id = z.string().uuid();

const elementSchema = z.object({ id, items: z.array(id).max(60).optional() }).strict();
const selectionSchema = z.object({ id, items: z.array(elementSchema).min(1).max(60).optional() }).strict();

const planSchema = z
  .object({
    template: z.literal(VERSION_TEMPLATE),
    approach: line(300),
    reason: line(600),
    prioritized: z.array(line(200)).max(12).default([]),
    keywords: z.array(line(60)).max(30).default([]),
    // Lo que pide la oferta y el CV no respalda.
    unsupported: z.array(line(200)).max(20).default([]),
  })
  .strict();
export type VersionPlan = z.infer<typeof planSchema>;

export const resumeVersionSchema = z
  .object({
    focus: line(120),
    // Imagen que la persona adjuntó en la conversación; sin ella, CV sin foto.
    photoAttachmentId: z.string().uuid().optional(),
    title: line(160).optional(),
    sections: z.array(selectionSchema).min(1).max(30).optional(),
    rewrite: z.object({ sectionId: id, paragraphs: z.array(line(2000)).min(1).max(20) }).strict().optional(),
    plan: planSchema,
  })
  .strict();
export type ResumeVersionParams = z.infer<typeof resumeVersionSchema>;

export interface Change {
  section: string;
  text: string;
}
export interface VersionDifferences {
  removed: Change[];
  moved: Change[];
  rewritten: { section: string; before: string; after: string }[];
}

type Element = { id: string };
type Selection = { id: string; items?: string[] };

function pick<T extends Element>(available: T[], ids: string[], where: string): T[] {
  if (new Set(ids).size !== ids.length) throw new Error(`repeated id in ${where}`);
  return ids.map((wanted) => {
    const found = available.find((a) => a.id === wanted);
    if (!found) throw new Error(`id ${wanted} does not belong to ${where}: copy the ids from get_resume_master`);
    return found;
  });
}

// Grupos y entradas admiten elegir sus elementos o viñetas.
function within<T extends Element, C extends Element>(available: T[], wanted: Selection[], where: string, children: (t: T) => C[], put: (t: T, c: C[]) => T): T[] {
  const chosen = pick(available, wanted.map((w) => w.id), where);
  return chosen.map((element, i) => {
    const ids = wanted[i].items;
    return ids ? put(element, pick(children(element), ids, where)) : element;
  });
}

function selectElements(s: MasterSection, wanted: Selection[]): MasterSection {
  const where = `section «${s.title}»`;
  const flat = <T extends Element>(available: T[]) => {
    if (wanted.some((w) => w.items)) throw new Error(`the elements of ${where} have no sub-elements`);
    return pick(available, wanted.map((w) => w.id), where);
  };
  switch (s.type) {
    case 'text':
      return { ...s, paragraphs: flat(s.paragraphs) };
    case 'list':
      return { ...s, items: flat(s.items) };
    case 'groups': {
      if (wanted.some((w) => w.items?.length === 0)) throw new Error(`a group of ${where} cannot be left empty: omit it instead`);
      return { ...s, groups: within(s.groups, wanted, where, (g) => g.items, (g, items) => ({ ...g, items })) };
    }
    case 'entries':
      return { ...s, entries: within(s.entries, wanted, where, (x) => x.bullets, (x, bullets) => ({ ...x, bullets })) };
  }
}

// ---------- Diferencias ----------

interface Node {
  id: string;
  text: string;
  /** Lo que se informa si se quita entero: con periodo y lo que contiene. */
  whole: string;
  children: Node[];
}
const leaf = (t: { id: string; text: string }): Node => ({ id: t.id, text: t.text, whole: t.text, children: [] });

function branch(id: string, text: string, items: { id: string; text: string }[], period?: string): Node {
  const head = period ? `${text} (${period})` : text;
  const whole = items.length ? `${head}: ${items.map((i) => i.text).join(' | ')}` : head;
  return { id, text, whole, children: items.map(leaf) };
}

function nodes(s: MasterSection): Node[] {
  switch (s.type) {
    case 'text':
      return s.paragraphs.map(leaf);
    case 'list':
      return s.items.map(leaf);
    case 'groups':
      return s.groups.map((g) => branch(g.id, g.label, g.items));
    case 'entries':
      return s.entries.map((x) => branch(x.id, [x.title, x.entity].filter(Boolean).join(' · '), x.bullets, x.period));
  }
}

// Movidos: los que quedan fuera de la subsecuencia más larga que conserva el
// orden del maestro (así solo se señala lo que de verdad cambió de sitio).
function movedIds(before: string[], after: string[]): Set<string> {
  const position = new Map(before.map((key, i) => [key, i]));
  const kept = after.filter((key) => position.has(key));
  const chains: string[][] = [];
  kept.forEach((key, i) => {
    let best: string[] = [];
    for (let j = 0; j < i; j++) {
      if (position.get(kept[j])! < position.get(key)! && chains[j].length > best.length) best = chains[j];
    }
    chains.push([...best, key]);
  });
  const stable = new Set(chains.reduce((a, b) => (b.length > a.length ? b : a), [] as string[]));
  return new Set(kept.filter((key) => !stable.has(key)));
}

function compare(section: string, before: Node[], after: Node[], out: VersionDifferences, parent?: string) {
  const moved = movedIds(before.map((n) => n.id), after.map((n) => n.id));
  for (const old of before) {
    const now = after.find((n) => n.id === old.id);
    if (!now) {
      out.removed.push({ section, text: parent ? `${parent}: ${old.whole}` : old.whole });
      continue;
    }
    if (moved.has(old.id)) out.moved.push({ section, text: old.text });
    compare(section, old.children, now.children, out, old.text);
  }
}

function differences(master: ResumeMasterContent, content: ResumeMasterContent, rewrittenId?: string): VersionDifferences {
  const out: VersionDifferences = { removed: [], moved: [], rewritten: [] };
  if (content.header.title !== master.header.title) {
    out.rewritten.push({ section: 'Cargo', before: master.header.title, after: content.header.title });
  }
  // El orden entre columnas distintas no se ve en el documento.
  for (const placement of ['main', 'sidebar'] as const) {
    const column = (c: ResumeMasterContent) => c.sections.filter((s) => s.placement === placement).map((s) => s.id);
    for (const moved of movedIds(column(master), column(content))) {
      out.moved.push({ section: 'Secciones', text: master.sections.find((s) => s.id === moved)!.title });
    }
  }
  for (const old of master.sections) {
    const now = content.sections.find((s) => s.id === old.id);
    if (!now) out.removed.push({ section: old.title, text: 'Sección completa' });
    else if (old.id === rewrittenId) {
      const joined = (s: MasterSection) => nodes(s).map((n) => n.text).join('\n\n');
      if (joined(old) !== joined(now)) out.rewritten.push({ section: old.title, before: joined(old), after: joined(now) });
    } else compare(old.title, nodes(old), nodes(now), out);
  }
  return out;
}

/** Contenido de la versión y en qué difiere del maestro. Lanza si la selección no cuadra. */
export function composeVersion(master: ResumeMasterContent, { title, sections, rewrite }: ResumeVersionParams) {
  const chosen = sections ? pick(master.sections, sections.map((s) => s.id), 'the resume master') : master.sections;
  let composed = chosen.map((section, i) => {
    const wanted = sections?.[i].items;
    return wanted ? selectElements(section, wanted) : section;
  });

  if (rewrite) {
    const target = composed.find((s) => s.id === rewrite.sectionId);
    if (!target) throw new Error('the section to rewrite is not part of this version');
    if (target.type !== 'text') throw new Error('only a section of type text can be rewritten');
    if (sections?.find((s) => s.id === rewrite.sectionId)?.items) throw new Error('choose paragraphs or rewrite them, not both');
    const paragraphs = rewrite.paragraphs.map((text, i) => ({ id: target.paragraphs[i]?.id ?? `${target.id}:${i}`, text }));
    composed = composed.map((s) => (s === target ? { ...target, paragraphs } : s));
  }

  const content: ResumeMasterContent = { header: { ...master.header, title: title ?? master.header.title }, sections: composed };
  return { content, differences: differences(master, content, rewrite?.sectionId) };
}

// ---------- Textos del documento ----------

function sectionTexts(s: MasterSection): string[] {
  switch (s.type) {
    case 'text':
      return [s.title, ...s.paragraphs.map((p) => p.text)];
    case 'list':
      return [s.title, ...s.items.map((i) => i.text)];
    case 'groups':
      return [s.title, ...s.groups.flatMap((g) => [g.label, ...g.items.map((i) => i.text)])];
    case 'entries':
      return [s.title, ...s.entries.flatMap((x) => [x.title, x.entity, x.period, ...x.bullets.map((b) => b.text)].filter((v): v is string => !!v))];
  }
}

/** Lo que tiene que poder leerse en el PDF. Los enlaces se imprimen sin esquema. */
export function expectedTexts({ header: h, sections }: ResumeMasterContent): string[] {
  return [h.name, h.title, h.email, h.phone, h.location, ...sections.flatMap(sectionTexts)].filter((v): v is string => !!v);
}

// ---------- Avisos ----------

const COMMON = new Set(
  `a al ante bajo como con contra cual cuando de del desde donde dos durante e el ella en entre era es esta este esto fue ha han hasta hay la las le les lo los mas me mi mis muy ni no nos o otra otro para pero por que quien se ser si sin sobre son soy su sus tambien tanto te tengo tiene toda todo tras tres tu u un una uno unos y ya yo
  amplia amplio actualmente ademas alta alto años año capacidad capaz centrada centrado claro conocimiento conocimientos construccion construyendo creacion creando desarrollando desarrollo diseñando diseño enfocada enfocado enfoque equipo equipos especializada especializado experiencia herramientas manejo nivel orientada orientado perfil practica proyecto proyectos solida solido soluciones solucion trabajo trabajando uso usando
  an and are as at be by for from has have i in is it my of on or that the this to was with years experience`
    .split(/\s+/)
    .map(fold),
);

const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}+#]*(?:[./-][\p{L}\p{N}][\p{L}\p{M}\p{N}+#]*)*/gu;
const words = (text: string) => text.match(WORD) ?? [];

/**
 * Términos del texto nuevo que no aparecen en el maestro ni en los hechos
 * revisados. Es un aviso para la persona, no una prueba de que sean falsos.
 */
export function unbackedTerms(texts: string[], master: ResumeMasterContent, facts: string[]): string[] {
  const known = new Set<string>();
  for (const word of words([...expectedTexts(master), ...facts].join('\n')).map(fold)) {
    for (const part of [word, ...word.split(/[./-]/)]) known.add(part);
  }
  // Se tolera el plural en cualquiera de los dos sentidos.
  const backed = (w: string) => COMMON.has(w) || [w, `${w}s`, `${w}es`, w.replace(/s$/, ''), w.replace(/es$/, '')].some((v) => known.has(v));
  const found = new Map<string, string>();
  for (const word of words(texts.join('\n'))) {
    const key = fold(word);
    if (!backed(key) && !key.split(/[./-]/).every(backed)) found.set(key, word);
  }
  return [...found.values()];
}
