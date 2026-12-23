// Elementos HTML que no anidan: sin cierre, o el navegador los cierra solo.
const NOT_NESTING = new Set(
  'area base br col embed hr img input link meta source track wbr p li dt dd tr td th option'.split(
    ' ',
  ),
);
const LIMIT = { html: 1000, xml: 100 };

/**
 * Lanza si el documento anida demasiado. Los analizadores tardan un tiempo
 * cuadrático con la profundidad y una página de 5 MB bloquearía el proceso.
 * Recorre el texto una sola vez; ante etiquetas mal cerradas cuenta de más.
 */
export function assertShallow(text: string, kind: 'html' | 'xml') {
  const source = text.toLowerCase();
  const open = new Map<string, number>();
  const count = (tag: string) => open.get(tag) ?? 0;
  const skipTo = (mark: string, from: number) => {
    const at = source.indexOf(mark, from);
    return at < 0 ? source.length : at;
  };
  const name = /\/?[a-z][^\s<>/]*/y;
  let depth = 0;
  let at = skipTo('<', 0);
  while (at < source.length) {
    if (source.startsWith('<!--', at)) {
      at = skipTo('<', skipTo('-->', at + 4));
      continue;
    }
    if (kind === 'xml' && source.startsWith('<![cdata[', at)) {
      at = skipTo('<', skipTo(']]>', at));
      continue;
    }
    name.lastIndex = at + 1;
    const tag = name.exec(source)?.[0];
    if (!tag) {
      at = skipTo('<', at + 1);
      continue;
    }
    const end = tagEnd(source, at + 1 + tag.length);
    at = skipTo('<', end);
    if (kind === 'html' && NOT_NESTING.has(tag.replace('/', ''))) continue;
    if (tag.startsWith('/')) {
      const closed = tag.slice(1);
      if (count(closed) === 0) continue; // cierre suelto: no cierra nada
      open.set(closed, count(closed) - 1);
      depth--;
      continue;
    }
    const drawing = tag === 'svg' || tag === 'math' || count('svg') > 0;
    if (source[end - 1] === '/' && (kind === 'xml' || drawing)) continue;
    open.set(tag, count(tag) + 1);
    if (++depth > LIMIT[kind]) throw new Error('demasiados elementos anidados');
    if (kind === 'html' && !drawing && (tag === 'script' || tag === 'style'))
      at = skipTo(`</${tag}`, end);
  }
}

/** Posición del «>» que cierra la etiqueta, sin contar los que van entre comillas. */
function tagEnd(source: string, from: number): number {
  let afterEquals = false;
  for (let i = from; i < source.length; i++) {
    const char = source[i];
    if (char === '>') return i;
    if (afterEquals && (char === '"' || char === "'")) {
      i = source.indexOf(char, i + 1);
      if (i < 0) return source.length;
    }
    if (!/\s/.test(char)) afterEquals = char === '=';
  }
  return source.length;
}
