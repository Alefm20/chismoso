// Modelos comunes a partir de las ofertas de los Excel, y qué modelo común es un producto
// nuestro por su nombre. Funciones puras. Ante la duda no se crea ni se une nada: lo hace
// una persona.
import { normalize } from '../catalog/excel-import.js';
import type { ParsedMarketOffer } from './market-import.js';
import { compact, createMasterMatcher, SEVERAL, textMeasures, tokens, type MasterForMatch, type Measures } from './match-suggester.js';

export type CommonModel = {
  brand: string;
  model: string;
  /** Ruta de su categoría, si se sabe por lo que es. */
  path: string | null;
  /** Si no, la que dice el Excel. */
  category: string | null;
  /** Medidas de su nombre, solo las que dan un único valor. */
  measures: Partial<Record<keyof Measures, number>>;
};

/** El mismo modelo aunque cambien guiones, espacios o mayúsculas. */
export const modelKey = (brand: string, model: string) => `${compact(brand)}|${compact(model)}`;

/** HP vende estos números como tambor de imagen, no como tóner. */
const DRUMS = new Set(['19A', '32A', '34A'].map((m) => modelKey('HP', m)));
/** Primera palabra que dice qué es el artículo, no su marca. */
const KIND: Record<string, string | null> = {
  breaker: 'materiales/protecciones/breakers', spd: 'materiales/protecciones/spd', panel: null, inversor: null, bateria: null, controlador: null, modulo: null, cable: null,
};

/** Marca y código al principio del nombre: «LONGi LR5-72HPH-550M, 550 W monofacial». */
function fromTitle(o: ParsedMarketOffer): Pick<CommonModel, 'brand' | 'model' | 'path'> | null {
  const text = normalize(`${o.title} ${o.condition ?? ''}`);
  if (SEVERAL.test(text) || / no indicad[oa]\b/.test(text)) return null;
  const words = o.title.split(/,\s|\(/)[0].trim().split(/\s+/);
  const kind = normalize(words[0]);
  if (Object.hasOwn(KIND, kind)) words.shift();
  const at = words.findIndex((w) => !/^\p{L}+$/u.test(w));
  if (at < 1 || at > 3) return null;
  const [brand, codes] = [words.slice(0, at), words.slice(at)];
  // Una palabra en minúsculas («solar», «de») no es de la marca.
  if (brand.some((w) => w === w.toLowerCase())) return null;
  const isCode = (w: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(w) && (w.includes('-') || (/\d/.test(w) && /[a-z]/i.test(w)));
  const model = codes.join(' ');
  if (codes.length > 2 || !codes.every(isCode) || !/\d/.test(model) || compact(model).length < 5) return null;
  return { brand: brand.join(' '), model, path: KIND[kind] ?? null };
}

function single(title: string): CommonModel['measures'] {
  const found = Object.entries(textMeasures(title)).map(([unit, values]) => [unit, [...new Set(values)]] as const);
  return Object.fromEntries(found.filter(([, values]) => values.length === 1).map(([unit, values]) => [unit, values[0]]));
}

/** Uno por modelo, en el orden del archivo y con su forma de escribirlo más usada. */
export function commonModels(offers: readonly ParsedMarketOffer[]): CommonModel[] {
  const found = new Map<string, Map<string, { model: CommonModel; times: number }>>();
  for (const o of offers) {
    let model: CommonModel | null = null;
    if (o.brand && o.model) {
      // El Excel de Revolico: la marca es la de la impresora. No dice si es original o compatible, y aquí tampoco.
      model = { brand: o.brand, model: o.model, path: DRUMS.has(modelKey(o.brand, o.model)) ? 'toners/drums' : 'toners/laser', category: null, measures: {} };
    } else {
      const named = fromTitle(o);
      if (named) model = { ...named, category: o.category, measures: single(o.title) };
    }
    if (!model) continue;
    const key = modelKey(model.brand, model.model);
    const forms = found.get(key) ?? new Map<string, { model: CommonModel; times: number }>();
    found.set(key, forms);
    const form = `${model.brand} ${model.model}`;
    forms.set(form, { model: forms.get(form)?.model ?? model, times: (forms.get(form)?.times ?? 0) + 1 });
  }
  return [...found.values()].map((forms) => [...forms.values()].reduce((best, f) => (f.times > best.times ? f : best)).model);
}

/** Códigos de fábrica de HP que acaban en el modelo: CF283A es 83A; Q2612A, 12A; W1105A, 105A. */
const HP_CODE = /^(?:c[a-z]\d|q\d\d|w\d)(\d{2,3}[ax])$/;

/** El artículo es otro, aunque nombre el modelo para el que sirve. */
const ACCESSORY = /\b(?:para|chip|polvo|recarga|tambor|drum|cilindro|impresora|cable|conector|soporte|estructura|base|dongle|adaptador|repuesto|kit|control|funda|bandeja)\b/;
const PAGES = /\d[\d\s.,]*(?:paginas|pag|copias|hojas)\b/g;
const MEASURE = /\d+(?:[.,]\d+)?\s*(?:kwh|wh|kw|w|vac|vdc|v|ah|a|hz|mm2|mm|cm|m|kg)\b/g;

/**
 * Lo que queda del nombre al quitar la marca, su modelo y sus medidas. Si aún hay una cifra,
 * nombra otro modelo o una cantidad: lo decide una persona. En tóner no se quitan medidas,
 * porque «35A» es un modelo y no amperios.
 */
function namesSomethingElse(name: string, master: MasterForMatch): boolean {
  let rest = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (ACCESSORY.test(rest)) return true;
  const labels = [master.model, ...master.aliases].map(compact).filter(Boolean).sort((a, b) => b.length - a.length);
  if (compact(master.brand) === 'hp') rest = rest.replace(/[a-z0-9]+/g, (w) => (labels.includes(HP_CODE.exec(w)?.[1] ?? '-') ? ' ' : w));
  // El modelo aunque lleve otros guiones o espacios, pero no como parte de otro código.
  for (const label of labels) rest = rest.replace(new RegExp(`(?<![a-z0-9])${[...label].join('[^a-z0-9]*')}(?![a-z0-9])`, 'g'), ' ');
  rest = rest.replace(PAGES, ' ');
  if (master.market !== 'toners') rest = rest.replace(MEASURE, ' ');
  return /\d/.test(rest);
}

/** El único modelo común que lleva un nombre, si nada (medida, condición, varias unidades) invita a dudar. */
export function soleModel(name: string, masters: readonly MasterForMatch[]): MasterForMatch | null {
  const words = tokens(name).map((t) => t.text);
  const written = new Set<string>();
  for (let from = 0; from < words.length; from++) {
    for (let to = from + 1; to <= Math.min(words.length, from + 6); to++) written.add(words.slice(from, to).join(''));
    const code = HP_CODE.exec(words[from]);
    if (code) written.add(`hp:${code[1]}`);
  }
  const found = masters.filter((m) => {
    const brand = compact(m.brand);
    const labels = [m.model, ...m.aliases].map(compact).filter((l) => l.length >= 3 && /\d/.test(l));
    return written.has(brand) && labels.some((l) => written.has(l) || (brand === 'hp' && written.has(`hp:${l}`)));
  });
  if (found.length !== 1 || namesSomethingElse(name, found[0])) return null;
  const [match] = createMasterMatcher(found)({ title: name, brand: null, sku: null, condition: null, market: null });
  return match?.method === 'EXACTO' && match.warnings.length === 0 ? found[0] : null;
}
