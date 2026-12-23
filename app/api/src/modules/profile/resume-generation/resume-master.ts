import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { resumeHeaderSchema } from './resume-content.js';

// CV maestro: TODO el contenido del CV de la persona, en secciones ordenadas de
// título libre. El modelo aporta el texto; los ids los pone el servidor.
const line = (max = 200) => z.string().trim().min(1).max(max);
const list = <T extends z.ZodType>(item: T, max: number) => z.array(item).min(1).max(max);
const base = { title: line(120), placement: z.enum(['main', 'sidebar']).default('main') };

const sectionSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('text'), paragraphs: list(line(2000), 20) }).strict(),
  z.object({ ...base, type: z.literal('list'), items: list(line(1000), 60) }).strict(),
  z.object({ ...base, type: z.literal('groups'), groups: list(z.object({ label: line(120), items: list(line(200), 60) }).strict(), 20) }).strict(),
  z
    .object({
      ...base,
      type: z.literal('entries'),
      entries: list(
        z.object({ title: line(), entity: line().optional(), period: line(80).optional(), bullets: z.array(line(1000)).max(30).default([]) }).strict(),
        30,
      ),
    })
    .strict(),
]);

export const resumeMasterSchema = z.object({ header: resumeHeaderSchema, sections: list(sectionSchema, 30) }).strict();
export type ResumeMasterInput = z.infer<typeof resumeMasterSchema>;

export interface MasterText {
  id: string;
  text: string;
}

type SectionBase = { id: string; title: string; placement: 'main' | 'sidebar' };
export type MasterSection = SectionBase &
  (
    | { type: 'text'; paragraphs: MasterText[] }
    | { type: 'list'; items: MasterText[] }
    | { type: 'groups'; groups: { id: string; label: string; items: MasterText[] }[] }
    | { type: 'entries'; entries: { id: string; title: string; entity?: string; period?: string; bullets: MasterText[] }[] }
  );
export interface ResumeMasterContent {
  header: ResumeMasterInput['header'];
  sections: MasterSection[];
}

/** Pone ids; lo que ya estaba en el maestro anterior conserva el suyo. */
export function assignIds(input: ResumeMasterInput, previous?: ResumeMasterContent): ResumeMasterContent {
  // clave del contenido → ids anteriores, en orden.
  const known = new Map<string, string[]>();
  const remember = (key: unknown[], id: string) => {
    const k = JSON.stringify(key);
    known.set(k, [...(known.get(k) ?? []), id]);
  };
  for (const s of previous?.sections ?? []) {
    const at = [s.type, s.title];
    remember(at, s.id);
    if (s.type === 'text') s.paragraphs.forEach((p) => remember([...at, p.text], p.id));
    if (s.type === 'list') s.items.forEach((i) => remember([...at, i.text], i.id));
    if (s.type === 'groups') {
      for (const g of s.groups) {
        remember([...at, g.label], g.id);
        g.items.forEach((i) => remember([...at, g.label, i.text], i.id));
      }
    }
    if (s.type === 'entries') {
      for (const e of s.entries) {
        const entry = [...at, e.title, e.entity ?? null, e.period ?? null];
        remember(entry, e.id);
        e.bullets.forEach((b) => remember([...entry, b.text], b.id));
      }
    }
  }
  const idFor = (key: unknown[]) => known.get(JSON.stringify(key))?.shift() ?? randomUUID();
  const texts = (at: unknown[], values: string[]) => values.map((text) => ({ id: idFor([...at, text]), text }));

  return {
    header: input.header,
    sections: input.sections.map((s): MasterSection => {
      const at = [s.type, s.title];
      const head = { id: idFor(at), title: s.title, placement: s.placement };
      switch (s.type) {
        case 'text':
          return { ...head, type: s.type, paragraphs: texts(at, s.paragraphs) };
        case 'list':
          return { ...head, type: s.type, items: texts(at, s.items) };
        case 'groups':
          return { ...head, type: s.type, groups: s.groups.map((g) => ({ id: idFor([...at, g.label]), label: g.label, items: texts([...at, g.label], g.items) })) };
        case 'entries':
          return {
            ...head,
            type: s.type,
            entries: s.entries.map((e) => {
              const entry = [...at, e.title, e.entity ?? null, e.period ?? null];
              return { ...e, id: idFor(entry), bullets: texts(entry, e.bullets) };
            }),
          };
      }
    }),
  };
}

/** El borrador sin ids, para compararlo con el CV de origen. */
export function withoutIds({ header, sections }: ResumeMasterContent): ResumeMasterInput {
  const text = (values: MasterText[]) => values.map((v) => v.text);
  return {
    header,
    sections: sections.map(({ id: _id, ...s }) => {
      switch (s.type) {
        case 'text':
          return { ...s, paragraphs: text(s.paragraphs) };
        case 'list':
          return { ...s, items: text(s.items) };
        case 'groups':
          return { ...s, groups: s.groups.map((g) => ({ label: g.label, items: text(g.items) })) };
        case 'entries':
          return { ...s, entries: s.entries.map(({ id: _entry, bullets, ...e }) => ({ ...e, bullets: text(bullets) })) };
      }
    }),
  };
}

// ---------- Control determinista contra el CV de origen ----------

const KEY_CHAR = /[\p{L}\p{N}+#]/u;

// Letras y números, sin mayúsculas ni acentos: así no cuentan espacios,
// puntuación, viñetas, guiones de corte de línea ni letras separadas. En las
// cifras sí cuentan el separador, el signo y el %. Se recuerda dónde empezaba y
// acababa cada palabra para no dar por bueno un trozo («Java» en «JavaScript»).
function normalize(text: string) {
  let key = '';
  const edges = new Set([0]);
  const origin: number[] = [];
  text.split('\n').forEach((raw, row) => {
    const chars = [
      ...raw
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[‐‑–—−]/g, '-')
        .replace(/(\d)\s*-\s*(?=\d)/g, '$1-')
        .replace(/(\d)\s+%/g, '$1%'),
    ];
    const digit = (i: number) => /\d/.test(chars[i] ?? '');
    chars.forEach((char, i) => {
      const inFigure =
        char === '%' ||
        ('.,:/-'.includes(char) && digit(i - 1) && digit(i + 1)) ||
        (char === '-' && digit(i + 1) && /^[\s([]?$/.test(chars[i - 1] ?? ''));
      if (inFigure || KEY_CHAR.test(char)) {
        key += char;
        for (let n = 0; n < char.length; n++) origin.push(row);
      } else edges.add(key.length);
    });
    edges.add(key.length);
  });
  return { key, edges, origin };
}

type Normalized = ReturnType<typeof normalize>;
type Span = { at: number; length: number };

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const literal = (value: string) => escapeRegExp(normalize(value).key);
// El teléfono es el mismo con cualquier separador.
const phonePattern = (phone: string) => `\\+?${phone.replace(/\D/g, '').split('').join('[-.]?')}`;

/** Apariciones de palabras completas. */
function occurrences(haystack: Normalized, pattern: string): Span[] {
  const found: Span[] = [];
  if (!pattern) return found;
  const search = new RegExp(pattern, 'g');
  for (let match = search.exec(haystack.key); match; match = search.exec(haystack.key)) {
    const at = match.index;
    if (haystack.edges.has(at) && haystack.edges.has(at + match[0].length)) found.push({ at, length: match[0].length });
    search.lastIndex = at + 1;
  }
  return found;
}

function sectionTexts(s: ResumeMasterInput['sections'][number]): string[] {
  switch (s.type) {
    case 'text':
      return [s.title, ...s.paragraphs];
    case 'list':
      return [s.title, ...s.items];
    case 'groups':
      return [s.title, ...s.groups.flatMap((g) => [g.label, ...g.items])];
    case 'entries':
      return [s.title, ...s.entries.flatMap((e) => [e.title, e.entity, e.period, ...e.bullets].filter((v): v is string => !!v))];
  }
}

/**
 * `missing`: líneas del CV de origen con algo que no está en el maestro.
 * `added`: textos del maestro que no salen del CV de origen.
 * Cada texto del maestro cubre UNA sola aparición del original: lo repetido hay
 * que incluirlo tantas veces como aparece. Correo, teléfono y enlaces no cuentan
 * en `added`: los bloquea findUnverifiedContacts.
 */
export function compareWithSource(master: ResumeMasterInput, source: string) {
  const original = normalize(source);
  const { name, title, email, phone, location, links } = master.header;
  const covered = Array.from({ length: original.key.length }, () => false);
  const free = ({ at, length }: Span) => !covered.slice(at, at + length).includes(true);
  const rowOf = (span: Span) => original.origin[span.at];
  const take = (spans: Span[], allowed: (span: Span) => boolean = () => true) => {
    const span = spans.find((s) => free(s) && allowed(s));
    if (span) covered.fill(true, span.at, span.at + span.length);
    return span;
  };

  const bare = (url: string) => [url, url.replace(/^https?:\/\//i, ''), url.replace(/^(https?:\/\/)?(www\.)?/i, '')].map((v) => literal(v.replace(/\/+$/, '')));
  type Item = { patterns: string[]; value?: string; contact?: boolean; link?: number };
  const items: Item[] = [
    ...[name, title, location, ...master.sections.flatMap(sectionTexts)].filter((v): v is string => !!v).map((value) => ({ patterns: [literal(value)], value })),
    { patterns: [literal(email)], contact: true },
    ...(phone ? [{ patterns: [phonePattern(phone)], contact: true }] : []),
    ...links.map((l, link) => ({ patterns: bare(l.url), contact: true, link })),
  ];
  // Primero los textos largos (un trozo corto no les quita su sitio); a igual
  // largo, por orden alfabético: el resultado no depende del orden del maestro.
  const size = (i: Item) => i.patterns[0].length;
  items.sort((a, b) => size(b) - size(a) || (a.patterns[0] < b.patterns[0] ? -1 : a.patterns[0] > b.patterns[0] ? 1 : 0));

  const added: string[] = [];
  const contactRows = new Set<number>();
  const urlRows = new Map<number, number>();
  for (const item of items) {
    const spans = item.patterns.map((p) => occurrences(original, p));
    const taken = spans.reduce<Span | undefined>((done, found) => done ?? take(found), undefined);
    if (item.value && spans[0].length === 0 && normalize(item.value).key) added.push(item.value);
    if (item.contact && taken) {
      contactRows.add(rowOf(taken));
      if (item.link !== undefined) urlRows.set(item.link, rowOf(taken));
    }
  }
  // Una etiqueta de enlace («GitHub») solo cubre la que está junto a un dato de
  // contacto: si no, taparía una skill o un título con el mismo nombre.
  links.forEach(({ label }, link) => {
    const found = occurrences(original, literal(label));
    if (found.length === 0) added.push(label);
    const above = (urlRows.get(link) ?? -1) - 1;
    take(found, (span) => contactRows.has(rowOf(span)) || rowOf(span) === above);
  });

  const lost = new Set(original.origin.filter((_, i) => !covered[i]));
  const missing = source.split('\n').filter((_, row) => lost.has(row)).map((l) => l.trim());
  return { missing: [...new Set(missing)], added: [...new Set(added)] };
}
