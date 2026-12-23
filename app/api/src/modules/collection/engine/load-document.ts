import { type CheerioAPI, load, stringStream } from 'cheerio';

const MAX_DEPTH = 1000;
const CHUNK = 16 * 1024;
const PROBE_FROM = 64 * 1024;
const PROBE_BUDGET_MS = 700;

/**
 * Analiza HTML o XML con htmlparser2, el analizador de cheerio que no
 * reconstruye etiquetas de formato: lee lo que está escrito, sin añadir
 * `tbody` ni otros elementos. Lanza si el documento anida demasiado.
 */
export function loadDocument(text: string, kind: 'html' | 'xml'): CheerioAPI {
  const options = { xml: { xmlMode: kind === 'xml' } };
  if (text.length > PROBE_FROM) assertAffordable(text, options);
  const $ = load(text, options);
  assertShallow($);
  if (kind === 'html') joinRoots($);
  return $;
}

const tooDeep = () => new Error('demasiados elementos anidados');

// El coste crece con el cuadrado de la profundidad: unos MB de etiquetas sin
// cerrar ocuparían el proceso durante minutos. Se analiza antes por trozos,
// que permite abandonar; una página normal de 5 MB tarda unos 150 ms. Se cuenta el
// tiempo de CPU del hilo: con el reloj, un servidor ocupado descartaría páginas buenas.
function assertAffordable(text: string, options: object) {
  const stream = stringStream(options, () => {});
  const started = process.threadCpuUsage();
  for (let at = 0; at < text.length; at += CHUNK) {
    stream.write(text.slice(at, at + CHUNK));
    const { user, system } = process.threadCpuUsage(started);
    if ((user + system) / 1000 > PROBE_BUDGET_MS) throw tooDeep();
  }
}

function assertShallow($: CheerioAPI) {
  const root: any = $.root()[0];
  let depth = 0;
  let node = root;
  while (node) {
    if (node.children?.length > 0) {
      node = node.children[0];
      if (++depth > MAX_DEPTH) throw tooDeep();
      continue;
    }
    while (node !== root && !node.next) {
      node = node.parent;
      depth--;
    }
    if (node === root) return;
    node = node.next;
  }
}

// Con miles de elementos en la raíz los selectores son cuadráticos: se cuelgan
// todos de uno solo.
function joinRoots($: CheerioAPI) {
  const root: any = $.root()[0];
  const wrapper: any = $('<page-root></page-root>')[0];
  wrapper.children = root.children;
  for (const child of wrapper.children) child.parent = wrapper;
  wrapper.parent = root;
  root.children = [wrapper];
}
