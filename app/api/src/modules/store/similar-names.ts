// ¿Un nombre de la tienda puede ser el de un producto nuestro? Funciones puras. Solo
// sirve para preguntar a una persona, nunca para unir: ante la duda, se parecen. Lo que
// descarta el parecido son dos modelos (HP 12A y HP 17A) o dos medidas (450 W y 550 W).
import { normalize } from '../catalog/excel-import.js';
import { type Measures, measuresDiffer, textMeasures, withoutMeasures } from '../market/match-suggester.js';

/** Parte de las palabras que deben compartir dos nombres si no llevan el mismo modelo. */
const MIN_SHARED = 0.5;
const EMPTY_WORDS = new Set(['a', 'al', 'con', 'de', 'del', 'el', 'en', 'la', 'las', 'los', 'o', 'para', 'por', 'y']);

interface Parsed {
  words: string[];
  /** Modelos y números sueltos: «12a», «tn1050», «664». Sin las medidas. */
  codes: string[];
  measures: Measures;
}

function parse(name: string): Parsed {
  // «TN-1050» es un solo código, pero en «negro-12A» el guion separa.
  const text = withoutMeasures(name).replace(/(?<![a-z0-9])([a-z]{1,4}|[a-z]*\d[a-z0-9]*)[-_](?=[a-z0-9]*\d)/g, '$1');
  const all = [...new Set(normalize(text).split(' '))].filter((w) => w && !EMPTY_WORDS.has(w));
  return {
    words: [...new Set(all.filter((w) => !/\d/.test(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)))],
    codes: all.filter((w) => /\d/.test(w)),
    measures: textMeasures(name),
  };
}

const hasLetter = (code: string) => /[a-z]/.test(code);

/** El mismo código, o uno escrito más largo: 85A y CE285A, 1050 y TN1050. 85A y 185A, no. */
function related(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short.length < 2) return false;
  return (long.endsWith(short) && hasLetter(long.slice(0, -short.length))) || (long.startsWith(short) && hasLetter(long.slice(short.length)));
}

export type NameMatcher<T> = (name: string) => T | null;

/** Buscador sobre nuestros productos: el de nombre más parecido, o null si ninguno puede serlo. */
export function createNameMatcher<T extends { name: string }>(products: readonly T[]): NameMatcher<T> {
  const parsed = products.map((product) => ({ product, ...parse(product.name) }));
  const byWord = new Map<string, number[]>();
  const codes = new Set<string>();
  parsed.forEach((p, i) => {
    for (const word of p.words) {
      const list = byWord.get(word);
      if (list) list.push(i);
      else byWord.set(word, [i]);
    }
    for (const code of p.codes) codes.add(code);
  });
  // Los que no tienen más que un código: no comparten ninguna palabra con nadie.
  const onlyCodes = parsed.flatMap((p, i) => (p.words.length === 0 ? [i] : []));

  return (name) => {
    const own = parse(name);
    const shared = new Map<number, number>();
    for (const word of own.words) for (const i of byWord.get(word) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    if (own.words.length === 0) parsed.forEach((p, i) => p.codes.length > 0 && shared.set(i, 0));
    else for (const i of onlyCodes) shared.set(i, 0);
    const same = new Set([...codes].filter((code) => own.codes.some((c) => related(c, code))));
    const strong = own.codes.some(hasLetter);

    let best: { product: T; score: number } | null = null;
    for (const [i, words] of shared) {
      const p = parsed[i];
      const common = p.codes.filter((c) => same.has(c));
      if (own.codes.length > 0 && p.codes.length > 0) {
        const model = strong && p.codes.some(hasLetter) ? common.some(hasLetter) : common.length > 0;
        if (!model) continue;
      }
      if (measuresDiffer(own.measures, p.measures)) continue;
      const total = own.words.length + own.codes.length + p.words.length + p.codes.length;
      const part = (2 * (words + Math.min(common.length, own.codes.length))) / total;
      const sameModel = common.some(hasLetter) || (strong && common.length > 0);
      if (part < MIN_SHARED && !sameModel) continue;
      const score = part + (sameModel ? 1 : 0);
      if (!best || score > best.score) best = { product: p.product, score };
    }
    return best?.product ?? null;
  };
}
