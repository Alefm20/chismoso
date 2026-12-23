// Tapa los teléfonos escritos en un texto libre (título, nota, condiciones…) antes de
// guardarlo: lo que se guarda en claro sale en listados, búsquedas y auditoría.
// Sin dependencias: la usan las rutas y las cargas en masa.
//
// Se tapa lo que tiene forma de teléfono cubano: 8 cifras que empiezan por 5 o 6
// (móvil) o por 2, 3, 4 o 7 (fijo), juntas o separadas, con o sin +53. Precios,
// medidas, fechas y referencias se reconocen por lo que las rodea. Una palabra de
// contacto («llamar», «cel», «whatsapp») cerca lo decide; con la duda, se tapa.

const MASK = '[teléfono]';
/** Marca interna: la palabra «teléfono» de MASK daría contexto a la cifra siguiente. */
const HOLE = '\uE000';

const DIGIT = String.raw`\p{Nd}`;
/** Separador entre cifras: espacios, puntos, guiones, paréntesis, invisibles y el recuadro de los emojis. */
const SEP = String.raw`[\p{Zs}\t\p{Cf}\uFE0F\u20E3.()\-‐-―_·]{0,4}`;
const digits = (first: string, rest: number) => `${first}(?:${SEP}${DIGIT}){${rest}}`;
const oneOf = (list: string) => `[${Array.from(list).flatMap((d) => [d, String.fromCodePoint(0xff10 + Number(d)), ...[0, 10, 20, 30, 40].map((n) => String.fromCodePoint(0x1d7ce + n + Number(d)))]).join('')}]`;
const five = oneOf('5');
const zero = oneOf('0');
const START = String.raw`(?<!${DIGIT})`;
const END = String.raw`[\uFE0F\u20E3]*(?!${DIGIT})`;

const CONTACT_LINK =
  /(?<![\p{L}\p{N}.%/=:@-])(?:https?:\/\/)?(?:www\.)?(?:wa\.me|(?:api|web|chat)\.whatsapp\.com|t\.me\/(?=\+?\p{Nd}{6}))(?:[/?][^\s]*|(?<=\/)[^\s]*)?|(?:whatsapp|tel|sms|callto):(?:\/\/)?(?=[^\s]*\p{Nd})[^\s]+/giu;
const WEB_LINK = /(?:https?:\/\/|www\.)[^\s\uE000]+/giu;
/** Dentro de un enlace normal un número de 8 cifras suele ser el del artículo: solo cuenta si dice que es un teléfono. */
const PHONE_IN_LINK = /(?<![\p{L}\p{N}])wa\.me|2F(?:www\.)?wa\.me|(?:api|web|chat)\.whatsapp\.com|(?:\+|%2B|(?<!\p{Nd})00)53\p{Nd}{8}(?!\p{Nd})|(?<!\p{Nd})53[5-7]\p{Nd}{7}(?!\p{Nd})|(?:tel|telefono|phone|whatsapp|cel|movil|mobile)=[^&\s]*\p{Nd}{6}/iu;

const PHONE_WORDS = 'tel[eé]fonos?|telefs?|telfs?|tel[eé]f|tels?|tlfs?|tfnos?|m[oó]vil(?:es)?|celular(?:es)?|cel|fijo|ll[aá]m(?:ar|e|en|a|as|ame|eme|enos|anos)|whats?\\s?app|watsapp?|wh?ats?app?|wasap|guasap|wsp|wpp|wa|ws|contactos?|contact(?:ar|e|en|arme|arnos)|escrib(?:ir|e|a|an|eme|anos)|phone|call';
const REF_WORDS = 'refs?|referencias?|sku|c[oó]d(?:igo)?s?|mod(?:elo)?s?|series?|serial|s/n|p/n|n[uú]mero de parte|part|art[ií]culo|ean|upc|id';
const LAST_WORD = new RegExp(String.raw`(?<!\p{L})(?:(${PHONE_WORDS})|(${REF_WORDS}))(?!\p{L})`, 'giu');
const PHONE_AFTER = new RegExp(String.raw`^[^\p{L}\p{N}]{0,4}(?:${PHONE_WORDS})(?!\p{L})`, 'iu');
const UNIT_AFTER = /^\p{Zs}{0,2}(?:(?:[kK]?[wW](?:[hHpP])?|V|A|[mM]?[aA][hH]|[hH]z|mm|cm|m2?|kg|[GTM]B|lm|rpm|BTU)(?![\p{L}\p{N}])|(?:p[aá]gs?|p[aá]ginas?|hojas|copias|unidades|uds?|ciclos|horas|cup|mn|usd|mlc|eur|euros?|pesos|cuc|d[oó]lares)(?![\p{L}])|[$€%])/iu;
const MONEY_BEFORE = /(?:[$€]|(?<!\p{L})(?:cup|usd|mlc|eur|precio|vale|cuesta))\p{Zs}?:?\p{Zs}?$/iu;

type Around = { hint: 'phone' | 'reference' | null; quantity: boolean; glued: boolean; next: string };

/** Qué dice el texto de alrededor sobre la cifra que hay en `at`. */
function around(text: string, at: number, end: number, field: 'text' | 'reference'): Around {
  const before = text.slice(Math.max(0, at - 30), at);
  const after = text.slice(end, end + 20);
  let hint: Around['hint'] = field === 'reference' ? 'reference' : null;
  // La palabra más cercana, si no hay otra cifra ni otro teléfono en medio.
  const clause = before.slice(Math.max(before.lastIndexOf(HOLE), before.search(/\p{Nd}[^\p{Nd}]*$/u)) + 1);
  for (const m of clause.matchAll(LAST_WORD)) hint = m[1] ? 'phone' : 'reference';
  if (PHONE_AFTER.test(after)) hint = 'phone';
  // Pegada a unas pocas mayúsculas es una referencia: CF283A, AB-1234.
  const glued = /(?:^|[^\p{L}])\p{Lu}{1,3}[-_]?$/u.test(before) || /^[-_]?\p{Lu}{1,3}(?!\p{L})/u.test(after);
  return { hint, quantity: UNIT_AFTER.test(after) || MONEY_BEFORE.test(before), glued, next: after };
}

/** Fecha, intervalo o cantidad: cifras con forma propia que no son un teléfono. */
function isNumber(raw: string, value: string, ctx: Around): boolean {
  if (/^(?:19|20)\d\d\D(?:0?[1-9]|1[0-2])\D(?:0?[1-9]|[12]\d|3[01])$/.test(raw)) return true;
  if (/^(?:0?[1-9]|[12]\d|3[01])[.-](?:0?[1-9]|1[0-2])[.-](?:19|20)\d\d$/.test(raw)) return true;
  if (/^(?:19|20)\d\d\D{1,3}(?:19|20)\d\d$/.test(raw)) return true;
  // 5000-6000, 5.000 - 6.000
  if (/^\d\.?\d00 ?[-–] ?\d\.?\d00$/.test(raw)) return true;
  if (value.endsWith('00000') || /^\d{5,}\.\d\d$/.test(raw)) return true;
  if (!ctx.quantity) return false;
  return /^\d{1,3}(?:[ .]\d{3})+$/.test(raw) || value.endsWith('000') || /^\d+0\D+\d+0$/.test(raw);
}

type Rule = { pattern: RegExp; phone: (raw: string, value: string, ctx: Around) => boolean };
const rule = (pattern: string, phone: Rule['phone']): Rule => ({ pattern: new RegExp(START + pattern + END, 'gu'), phone });
const OPEN = String.raw`\(?`;

// En este orden: cada regla ve ya tapado lo que encontraron las anteriores.
const RULES: Rule[] = [
  // Con el + o el 00 53 delante no hay duda.
  { pattern: new RegExp(String.raw`${OPEN}\+${SEP}${digits(DIGIT, 7)}(?:${SEP}${DIGIT}){0,7}${END}`, 'gu'), phone: (_, v) => v.length >= 10 },
  rule(`${OPEN}${zero}${SEP}${zero}${SEP}${five}${SEP}${oneOf('3')}${SEP}${digits(DIGIT, 7)}`, () => true),
  rule(`${five}${SEP}${oneOf('3')}${SEP}${digits(oneOf('234567'), 7)}`, (_, __, c) => c.hint === 'phone' || (c.hint !== 'reference' && !c.glued)),
  // Móvil.
  rule(OPEN + digits(oneOf('56'), 7), (raw, v, c) => c.hint === 'phone' || (c.hint !== 'reference' && !c.glued && !isNumber(raw, v, c))),
  // Fijo, también con el 0 o el 01 de larga distancia.
  rule(`${OPEN}(?:${zero}${SEP}(?:${oneOf('1')}${SEP})?)?${digits(oneOf('2347'), 7)}`, (raw, v, c) => {
    if (c.hint) return c.hint === 'phone';
    // 2279-1134-35: una medida con más partes.
    return !c.glued && !isNumber(raw, v, c) && !/^[-x×*]\p{Nd}/u.test(c.next);
  }),
  // Números cortos o de otra forma: solo si una palabra dice que es un teléfono.
  rule(`${digits(DIGIT, 5)}(?:${SEP}${DIGIT}){0,4}`, (_, __, c) => c.hint === 'phone' && !c.quantity),
];

function maskPlain(input: string, field: 'text' | 'reference'): string {
  let text = input;
  for (const { pattern, phone } of RULES) {
    let out = '';
    let from = 0;
    pattern.lastIndex = 0;
    for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
      const end = m.index + m[0].length;
      const raw = m[0].normalize('NFKC');
      if (phone(raw, raw.replace(/\D/g, ''), around(text, m.index, end, field))) {
        out += text.slice(from, m.index) + HOLE;
        from = end;
      } else {
        // Puede empezar un teléfono dentro de lo descartado: «12 53 00 02 46».
        pattern.lastIndex = m.index + 1;
      }
    }
    text = out + text.slice(from);
  }
  return text;
}

/**
 * El texto con cada teléfono y cada enlace de contacto (wa.me, tel:…) cambiado por
 * «[teléfono]». Repetirla no cambia nada. Un enlace que vuelve distinto es de contacto
 * y no se guarda como enlace. `reference`: el campo es un SKU o un modelo, así que solo
 * se tapa lo que lleva el prefijo del país.
 */
export function maskPhones(text: string, field: 'text' | 'reference' = 'text'): string {
  const links = text.replaceAll(MASK, HOLE).replace(CONTACT_LINK, HOLE);
  let out = '';
  let from = 0;
  for (const m of links.matchAll(WEB_LINK)) {
    out += maskPlain(links.slice(from, m.index), field) + (PHONE_IN_LINK.test(m[0]) ? HOLE : m[0]);
    from = m.index + m[0].length;
  }
  return (out + maskPlain(links.slice(from), field)).replaceAll(HOLE, MASK);
}
