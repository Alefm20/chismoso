import { load } from 'cheerio';

// Extracción determinista (sin LLM) del resumen de una oferta y de su empresa
// (B3a, DEC-106). Heurística por encabezados de sección y por patrones; no
// inventa nada: lo que no se encuentra queda vacío.

export const MAX_ITEMS = 15;
const MAX_ITEM_CHARS = 300;

export interface OfferSections {
  responsibilities: string[];
  requirements: string[];
  niceToHave: string[];
}

export interface CompanyInfo {
  what: string;
  size?: string;
  sector?: string;
  values: string[];
}

const BLOCKS = 'p,div,section,article,h1,h2,h3,h4,h5,h6,li,br,tr,dt,dd,blockquote';

// HTML -> líneas de texto. Se descartan scripts, estilos, navegación y pies;
// las viñetas se marcan con «- ».
export function htmlToLines(html: string): string[] {
  const $ = load(html);
  $('script,style,noscript,nav,footer,header,form,svg,iframe').remove();
  $('li').each((_, el) => {
    $(el).prepend('- ');
  });
  $(BLOCKS).each((_, el) => {
    $(el).append('\n');
    if (!/^(li|br)$/.test(el.tagName)) $(el).prepend('\n');
  });
  return $.root()
    .text()
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0);
}

type SectionKey = keyof OfferSections | 'other';

const HEADINGS: { key: SectionKey; pattern: RegExp }[] = [
  { key: 'niceToHave', pattern: /valorable|valorar[aá]|deseable|nice to have|bonus|\bplus\b|suma puntos|apreciable/i },
  { key: 'responsibilities', pattern: /responsabilidades|funciones|tareas|qu[eé] har[aá]s|d[ií]a a d[ií]a|responsibilities|what you('ll| will) do|your role|el puesto|the role|duties/i },
  { key: 'requirements', pattern: /requisitos|requerimientos|requirements|qu[eé] buscamos|what we('re| are) looking for|qualifications|must have|imprescindible|perfil|tu perfil|you have|experiencia requerida/i },
  { key: 'other', pattern: /ofrecemos|beneficios|benefits|we offer|what we offer|condiciones|sobre nosotros|about us|qui[eé]nes somos|proceso de selecci[oó]n|salario|salary|c[oó]mo aplicar|how to apply/i },
];

function headingKey(line: string): SectionKey | undefined {
  const text = line.replace(/^[-•*\s]+/, '').replace(/[:：]\s*$/, '');
  if (line.startsWith('- ') || text.length > 70) return undefined;
  return HEADINGS.find((h) => h.pattern.test(text))?.key;
}

function cleanItem(line: string) {
  return line.replace(/^(?:[-•*·]\s*|\d+[.)]\s+)+/, '').trim();
}

export function extractOfferSections(lines: string[]): OfferSections {
  const out: OfferSections = { responsibilities: [], requirements: [], niceToHave: [] };
  let current: SectionKey | undefined;
  for (const line of lines) {
    const key = headingKey(line);
    if (key) {
      current = key;
      continue;
    }
    if (!current || current === 'other') continue;
    const item = cleanItem(line);
    if (item.length < 3 || item.length > MAX_ITEM_CHARS) continue;
    if (out[current].length < MAX_ITEMS && !out[current].includes(item)) out[current].push(item);
  }
  return out;
}

const VALUES_HEADING = /valores|values|cultura|culture|principios|c[oó]mo somos/i;
const SIZE_RE = /(\d[\d.,]*)\s*(\+)?\s*(empleados|employees|personas|profesionales|trabajadores)/i;
const INDUSTRY_HINTS: { sector: string; pattern: RegExp }[] = [
  { sector: 'Desarrollo de software', pattern: /desarrollo (de )?(software|aplicaciones|web)|software development|consultor[ií]a (tecnol[oó]gica|it)/i },
  { sector: 'Marketing digital', pattern: /marketing digital|digital marketing/i },
  { sector: 'Comercio electrónico', pattern: /tienda online|e-?commerce/i },
  { sector: 'Logística', pattern: /log[ií]stica|logistics/i },
  { sector: 'Fintech', pattern: /fintech|pagos digitales|banca digital/i },
];

interface CompanyRecord {
  description?: string | null;
  industry?: string | null;
  size?: string | null;
}

// Qué hace la empresa (meta description o primer párrafo largo; si no, la
// ficha), tamaño y sector (de la web si lo dice, si no de la ficha) y valores.
export function extractCompanyInfo(html: string | undefined, company: CompanyRecord): CompanyInfo {
  let what = '';
  let size: string | undefined;
  let sector: string | undefined;
  const values: string[] = [];
  if (html) {
    const $ = load(html);
    const meta =
      $('meta[name="description"]').attr('content') ?? $('meta[property="og:description"]').attr('content');
    const lines = htmlToLines(html);
    what = (meta ?? lines.find((l) => !l.startsWith('- ') && l.length >= 40) ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const sizeMatch = SIZE_RE.exec(lines.join(' '));
    if (sizeMatch) size = `${sizeMatch[1]}${sizeMatch[2] ?? ''} ${sizeMatch[3].toLowerCase() === 'employees' ? 'empleados' : sizeMatch[3].toLowerCase()}`;
    sector = INDUSTRY_HINTS.find((h) => h.pattern.test(`${what} ${lines.slice(0, 40).join(' ')}`))?.sector;
    let inValues = false;
    for (const line of lines) {
      const isItem = line.startsWith('- ');
      if (!isItem && line.length <= 70) {
        inValues = VALUES_HEADING.test(line);
        continue;
      }
      if (inValues && isItem) {
        const v = cleanItem(line);
        if (v.length >= 3 && v.length <= 100 && values.length < 10) values.push(v);
      }
    }
  }
  if (!what && company.description) what = company.description.slice(0, 500);
  return {
    what,
    ...((size ?? company.size) ? { size: size ?? company.size ?? undefined } : {}),
    ...((sector ?? company.industry) ? { sector: sector ?? company.industry ?? undefined } : {}),
    values,
  };
}
