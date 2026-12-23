import type { FieldSource } from '../recipe/recipe.types.js';

/** Valor tal como venía. `number`: era un número JSON, ya con punto decimal. */
export interface RawValue {
  text: string;
  number?: boolean;
  /** El texto se cortó: no sirve para un dato exacto. */
  cut?: boolean;
}

/** Un producto en la página: devuelve los valores distintos de un origen. */
export type Unit = (source: FieldSource) => RawValue[];

// Guarda el número como estaba escrito: los importes no pasan por float.
class JsonNumber {
  constructor(readonly text: string) {}
}

type Reviver = (
  key: string,
  value: unknown,
  context?: { source?: string },
) => unknown;
const keepNumbers: Reviver = (_key, value, context) =>
  typeof value === 'number'
    ? new JsonNumber(context?.source ?? String(value))
    : value;

/** Lanza SyntaxError si el texto no es JSON. */
export function parseJson(text: string): unknown {
  return JSON.parse(text, keepNumbers);
}

/**
 * Sigue una ruta con puntos («offers.price»). Al pasar por una lista entra en
 * todos sus elementos, salvo que la clave sea un índice.
 */
export function valuesAt(node: unknown, path: string): RawValue[] {
  let nodes: unknown[] = [node];
  for (const key of path.split('.')) {
    nodes = nodes
      .flatMap((n) => (Array.isArray(n) && !/^\d+$/.test(key) ? n : [n]))
      .flatMap((n) => child(n, key));
  }
  return distinct(nodes.flat().flatMap(toRaw));
}

/** Lista de productos en `path` («$» es la raíz); `undefined` si no es una lista. */
export function jsonUnits(root: unknown, path: string): Unit[] | undefined {
  let list = root;
  if (path !== '$')
    for (const key of path.split('.')) list = child(list, key)[0];
  if (!Array.isArray(list)) return undefined;
  return list.map(
    (node): Unit =>
      (source) =>
        source.from === 'constant'
          ? [{ text: source.path }]
          : valuesAt(node, source.path),
  );
}

export function distinct(values: RawValue[]): RawValue[] {
  return [...new Map(values.map((v) => [v.text, v])).values()];
}

function child(node: unknown, key: string): unknown[] {
  if (typeof node !== 'object' || node === null || !Object.hasOwn(node, key))
    return [];
  return [(node as Record<string, unknown>)[key]];
}

function toRaw(value: unknown): RawValue[] {
  if (value instanceof JsonNumber) return [{ text: value.text, number: true }];
  if (typeof value === 'boolean') return [{ text: String(value) }];
  return typeof value === 'string' && value.trim()
    ? [{ text: value.trim() }]
    : [];
}
