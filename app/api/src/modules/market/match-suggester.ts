// Qué producto maestro puede ser el de una oferta, y por qué. Funciones puras: el
// sistema solo sugiere, y una persona confirma.
// - Se buscan la marca, el modelo o un alias enteros, se escriban con guiones o sin
//   ellos («TN-1050», «TN1050»). Un trozo de otro código no cuenta: 85A no es 185A.
// - Solo equivalentes (RULE-025): otro mercado, otra condición (usado, reparado) u otra
//   medida (450 W y 550 W) descartan el producto por mucho que se parezca el nombre.
import { normalize } from '../catalog/excel-import.js';

export type MasterForMatch = { id: string; brand: string; model: string; aliases: string[]; attributes: unknown; /** Clave de su mercado. */ market: string };
export type OfferForMatch = {
  title: string;
  brand: string | null;
  sku: string | null;
  condition: string | null;
  /** Clave del mercado de su categoría; null si no se sabe. */
  market: string | null;
};
export type MatchSuggestion = {
  masterProductId: string;
  /** 0 a 1. */
  confidence: number;
  /** EXACTO: marca y modelo enteros. */
  method: 'EXACTO' | 'ATRIBUTOS';
  reasons: string[];
  /** Lo que la persona debe comprobar antes de confirmar. */
  warnings: string[];
};

export const EXACT_CONFIDENCE = 0.97;
const MIN_CONFIDENCE = 0.35;
const MAX_SUGGESTIONS = 3;
const WEIGHT = { brand: 0.25, model: 0.45, similar: 0.4, measure: 0.15 };
/** Palabras seguidas que puede ocupar un código o una marca. */
const MAX_WORDS = 8;
/** Más productos de la misma marca y medida no dicen nada. */
const MAX_SAME_MEASURE = 10;
/** Un código o alias que comparten más productos es una palabra corriente. */
const MAX_SAME_CODE = 20;

const plain = (s: string) => s.normalize('NFKC').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Solo letras y cifras, en minúsculas: «TN-1050» y «tn 1050» son lo mismo. */
export const compact = (s: string) => normalize(s.normalize('NFKC')).replace(/ /g, '');

// ---------- Medidas ----------
type Unit = 'W' | 'kWh' | 'V' | 'A' | 'm' | 'mm2' | 'páginas';
export type Measures = Partial<Record<Unit, number[]>>;
const UNITS: [pattern: string, unit: Unit, factor: number][] = [
  ['kwp?', 'W', 1000], ['wp?|watts?', 'W', 1], ['kwh', 'kWh', 1], ['wh', 'kWh', 0.001], ['v(?:dc|ac|cc|ca)?|volts?|voltios?', 'V', 1], ['a|amp|amperios?', 'A', 1],
  ['mm2?', 'mm2', 1], ['m|mts?|metros?', 'm', 1], ['pags?|paginas?|copias', 'páginas', 1],
];
// El número no puede ser parte de un código (CS6W-550MS).
const MEASURE = new RegExp(`(?<![\\p{L}\\p{N}.,_-])(\\d{1,7}(?:[.,]\\d{1,4})?)[\\s-]?(${UNITS.map(([p]) => p).join('|')})(?![\\p{L}\\p{N}])(?!-\\p{N})`, 'gu');
const ATTRIBUTES: Record<string, { unit: Unit; factor: number }> = {
  potencia_w: { unit: 'W', factor: 1 }, potencia_kw: { unit: 'W', factor: 1000 }, capacidad_kwh: { unit: 'kWh', factor: 1 }, voltaje_v: { unit: 'V', factor: 1 },
  corriente_a: { unit: 'A', factor: 1 }, longitud_m: { unit: 'm', factor: 1 }, seccion_mm2: { unit: 'mm2', factor: 1 }, paginas: { unit: 'páginas', factor: 1 },
};
const tidy = (n: number) => Number(n.toPrecision(10));
const UNIT_OF = UNITS.map(([p, unit, factor]) => ({ whole: new RegExp(`^(?:${p})$`), unit, factor }));

/** Medidas escritas en un texto, por unidad. «1.500 W» puede ser 1,5 o 1500: van las dos. */
export function textMeasures(text: string): Measures {
  const out: Measures = {};
  for (const [, digits, written] of plain(text).matchAll(MEASURE)) {
    const { unit, factor } = UNIT_OF.find((u) => u.whole.test(written))!;
    const values = [Number(digits.replace(',', '.'))];
    if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(digits)) values.push(Number(digits.replace(/[.,]/, '')));
    (out[unit] ??= []).push(...values.map((v) => tidy(v * factor)));
  }
  return out;
}

/** El texto sin sus medidas, para buscar códigos. Los amperios se quedan: «12A» también es un modelo de tóner. */
export const withoutMeasures = (text: string): string =>
  plain(text).replace(MEASURE, (whole: string, _digits: string, written: string) => (UNIT_OF.find((u) => u.whole.test(written))!.unit === 'A' ? whole : ' '));

/** Los dos textos dan la misma clase de medida y ninguna coincide: 450 W y 550 W. */
export const measuresDiffer = (a: Measures, b: Measures): boolean =>
  (Object.keys(a) as Unit[]).some((unit) => b[unit] !== undefined && !a[unit]!.some((x) => b[unit]!.some((y) => equalMeasure(unit, x, y))));

function masterMeasures(attributes: unknown): { unit: Unit; value: number }[] {
  if (!attributes || typeof attributes !== 'object') return [];
  return Object.entries(attributes as Record<string, unknown>).flatMap(([key, v]) => {
    const a = Object.hasOwn(ATTRIBUTES, key) ? ATTRIBUTES[key] : undefined;
    return a && typeof v === 'number' && v > 0 ? [{ unit: a.unit, value: tidy(v * a.factor) }] : [];
  });
}

/** Un sistema de 48 V se anuncia también como de 51,2 V; lo demás tiene que ser igual. */
const equalMeasure = (unit: Unit, a: number, b: number) => (unit === 'V' ? Math.abs(a - b) <= 0.1 * Math.max(a, b) : Math.abs(a - b) <= 1e-6 * Math.max(a, b));

// ---------- Condición ----------
const NOT_USED = /\b(?:sin (?:uso|usar)|(?:no|nunca|jamas) (?:usad|reparad|recargad)[oa]s?)\b/g;
const USED = /\b(?:usad[oa]s?|segunda mano|(?:reparad|reacondicionad|recargad|rellenad|averiad)[oa]s?|refurbished|rot[oa]s?|defectuos[oa]s?|para piezas|(?<!al )vaci[oa]s?)\b|\bde uso$/;
const isUsed = (texts: (string | null)[]) => texts.some((t) => t !== null && USED.test(normalize(t).replace(NOT_USED, '')));
/** Habla de varias unidades o de un conjunto. */
export const SEVERAL = /\b(?:cajas?|pallets?|palets?|paquetes?|packs?|lotes?|juegos?|kits?|combos?|pares?|docenas?)\b|\b(?:[2-9]|[1-9]\d+) (?:paneles|unidades|uds?|piezas|toners?|baterias|cartuchos|rollos|inversores)\b/;

/** Por qué no son lo mismo. Vacío: nada lo impide. */
export function equivalenceIssues(offer: OfferForMatch, m: MasterForMatch, measures = textMeasures(offer.title)): string[] {
  const issues: string[] = [];
  if (offer.market !== null && offer.market !== m.market) issues.push('Son de distinto mercado');
  const used = isUsed([offer.title, offer.condition]);
  if (used !== isUsed([m.model, ...m.aliases])) issues.push(used ? 'La oferta es de algo usado, reparado o recargado y el producto no' : 'El producto es usado, reparado o recargado y la oferta no lo dice');
  for (const { unit, value } of masterMeasures(m.attributes)) {
    const found = measures[unit];
    if (found && !found.some((f) => equalMeasure(unit, f, value))) issues.push(`Distinta medida: la oferta dice ${[...new Set(found)].slice(0, 3).join(' o ')} ${unit} y el producto es de ${value} ${unit}`);
  }
  return issues;
}

// ---------- Búsqueda ----------
type Token = { text: string; /** Unida a la anterior con un guion: es el mismo código. */ glued: boolean };
export const tokens = (text: string): Token[] => {
  const s = plain(text);
  return [...s.matchAll(/[a-z0-9]+/g)].map((t) => ({ text: t[0], glued: /[a-z0-9][-_]$/.test(s.slice(Math.max(0, t.index - 2), t.index)) }));
};
type Code = { master: MasterForMatch; label: string; model: boolean };
type Hit = { code: Code; field: number; from: number; to: number; /** Es una parte de un código más largo. */ partial: boolean };

/** `rejected`: productos que una persona ya descartó para esa oferta. */
export type MasterMatcher = (offer: OfferForMatch, rejected?: ReadonlySet<string>) => MatchSuggestion[];

/**
 * Buscador sobre el catálogo: devuelve hasta 3 productos por oferta, el más probable
 * primero. Modelos, alias y marcas van en un índice; no se recorren por cada oferta.
 */
export function createMasterMatcher(masters: readonly MasterForMatch[]): MasterMatcher {
  const codes = new Map<string, Code[]>();
  const brands = new Set<string>();
  const byMeasure = new Map<string, MasterForMatch[]>();
  let longest = 0;
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const m of masters) {
    const brand = compact(m.brand);
    if (brand) brands.add(brand);
    longest = Math.max(longest, brand.length);
    for (const [label, model] of [[m.model, true], ...m.aliases.map((a) => [a, false] as const)] as const) {
      const key = compact(label);
      if (key.length < (/\d/.test(key) && /[a-z]/.test(key) ? 3 : 4)) continue;
      push(codes, key, { master: m, label, model });
      longest = Math.max(longest, key.length);
    }
    for (const { unit, value } of masterMeasures(m.attributes)) push(byMeasure, `${brand}|${unit}|${value}`, m);
  }

  return (offer, rejected) => {
    const measures = textMeasures(offer.title);
    const offerBrands = new Set<string>();
    const hits: Hit[] = [];
    [offer.title, offer.brand, offer.sku].forEach((text, field) => {
      const words = tokens(text ?? '');
      for (let from = 0; from < words.length; from++) {
        let key = '';
        for (let to = from; to < Math.min(words.length, from + MAX_WORDS); to++) {
          key += words[to].text;
          if (key.length > longest) break;
          if (brands.has(key)) offerBrands.add(key);
          const same = codes.get(key) ?? [];
          if (same.length <= MAX_SAME_CODE) for (const code of same) hits.push({ code, field, from, to, partial: words[from].glued || words[to + 1]?.glued === true });
        }
      }
    });
    for (const h of hits) h.partial ||= hits.some((o) => o.field === h.field && o.from <= h.from && o.to >= h.to && o.to - o.from > h.to - h.from);

    const possible = new Map<string, { master: MasterForMatch; hits: Hit[] }>();
    for (const h of hits) {
      const c = possible.get(h.code.master.id);
      if (c) c.hits.push(h);
      else possible.set(h.code.master.id, { master: h.code.master, hits: [h] });
    }
    for (const brand of offerBrands) {
      for (const [unit, values] of Object.entries(measures)) {
        for (const value of new Set(values)) {
          const same = byMeasure.get(`${brand}|${unit}|${value}`) ?? [];
          if (same.length <= MAX_SAME_MEASURE) for (const m of same) if (!possible.has(m.id)) possible.set(m.id, { master: m, hits: [] });
        }
      }
    }

    const found = [...possible.values()].filter((c) => !rejected?.has(c.master.id)).flatMap((c) => score(offer, c.master, c.hits, measures, offerBrands.has(compact(c.master.brand))) ?? []);
    return found.sort((a, b) => b.confidence - a.confidence || (a.masterProductId < b.masterProductId ? -1 : 1)).slice(0, MAX_SUGGESTIONS);
  };
}

function score(offer: OfferForMatch, m: MasterForMatch, hits: Hit[], measures: Measures, brandHit: boolean): MatchSuggestion | null {
  // La oferta dice otra marca, o solo coincide un número suelto.
  if (!brandHit && (offer.brand || hits.every((h) => /^\d+$/.test(compact(h.code.label))))) return null;
  if (equivalenceIssues(offer, m, measures).length > 0) return null;
  const reasons: string[] = [];
  const warnings: string[] = [];
  let confidence = 0;
  if (brandHit) {
    confidence += WEIGHT.brand;
    reasons.push(`Es de la marca ${m.brand}`);
  } else warnings.push(`La oferta no dice la marca (${m.brand})`);

  const model = hits.filter((h) => h.code.model && /\d/.test(h.code.label));
  const whole = model.find((h) => !h.partial);
  const similar = whole ?? model[0] ?? hits.find((h) => !h.partial) ?? hits.at(0);
  if (whole) {
    confidence += WEIGHT.model;
    reasons.push(`Lleva el modelo exacto ${m.model}`);
  } else if (similar) {
    confidence += WEIGHT.similar;
    reasons.push(similar.code.model ? `Lleva el modelo ${m.model}` : `Lleva la referencia ${similar.code.label} de este producto`);
    if (similar.code.model && similar.partial) warnings.push('El código de la oferta es más largo: puede ser otra versión');
  } else warnings.push('Solo coinciden la marca y la medida: comprueba el modelo');

  const own = masterMeasures(m.attributes);
  const said = own.filter(({ unit }) => measures[unit]);
  if (said.length > 0) {
    confidence += WEIGHT.measure;
    reasons.push(`Misma medida: ${said.map(({ unit, value }) => `${value} ${unit}`).join(', ')}`);
  } else if (own.length > 0) warnings.push(`La oferta no dice la medida; el producto es de ${own[0].value} ${own[0].unit}`);
  if (SEVERAL.test(normalize(`${offer.title} ${offer.condition ?? ''}`))) warnings.push('Habla de varias unidades o de un conjunto: comprueba que el precio es por una');

  const exact = brandHit && whole !== undefined;
  confidence = exact ? EXACT_CONFIDENCE : Math.round(confidence * 100) / 100;
  return confidence < MIN_CONFIDENCE ? null : { masterProductId: m.id, confidence, method: exact ? 'EXACTO' : 'ATRIBUTOS', reasons, warnings };
}
