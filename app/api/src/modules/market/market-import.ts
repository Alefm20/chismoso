// Lectura de los dos Excel de precios ya reunidos, reconocidos por sus cabeceras:
// - «Precios de la competencia»: hoja Precios (una observación por fila) y, si está,
//   hoja Evolución (una fila por producto y vendedor, una columna por fecha).
// - «Ofertas de tóner» de Revolico: una fila por anuncio y modelo.
// El contenido es un DATO: nada se evalúa y lo ambiguo (importe, moneda, fecha, dos
// precios el mismo día) es un error de su fila, nunca una suposición. Los errores y
// avisos no repiten lo que dice la celda: puede traer un teléfono. Los textos salen ya
// con los teléfonos tapados; `seller`, `phone` y `key` van en claro y no deben salir de
// la API ni guardarse así: los cifra market-import.service.ts.
import { AppError } from '../../core/errors/app-error.js';
import { ImportFileError, readXlsx, type Scalar, type XlsxRow, type XlsxSheet } from '../../core/files/xlsx.js';
import { Prisma } from '../../generated/prisma/client.js';
import { normalize } from '../catalog/excel-import.js';
import { isDay } from '../fx/exchange-rate.service.js';
import { BAIT_WARNING, isBaitPrice, isPrivateSeller } from './bait-price.js';
import { isWebUrl } from './market.schemas.js';
import { checkObservation } from './offer-price.service.js';
import { maskPhones } from './phone-mask.js';

/** Filas por hoja, sin contar la cabecera. */
export const MAX_MARKET_ROWS = 5000;
/** Fechas distintas en todo el archivo: cada una se busca en las tasas. */
export const MAX_MARKET_DAYS = 400;
export const MAX_MARKET_PRICES = 10_000;
/** Celdas de la hoja Evolución (filas por fechas). */
const MAX_EVOLUTION_CELLS = 200_000;
const HEADER_SCAN_ROWS = 20;
const MAX_COLUMNS = MAX_MARKET_DAYS + 20;
const MAX_TITLE = 300;
const MAX_NOTE = 1000;
const SHARED_WARNING = 'Un solo precio para varios modelos: queda dudoso, y fuera de las medianas, hasta que alguien lo revise';

export type MarketFormat = 'PRECIOS' | 'REVOLICO';
export type FilePrice = { date: string; amount: string; currency: string };
export type ParsedMarketRow = {
  sheet: string;
  /** Número de fila en la hoja (1 = primera). */
  row: number;
  title: string;
  /** Oferta a la que pertenece; null si no se puede saber cuál es. */
  key: string | null;
  /** El de la fila; en Evolución, el último de los que añade. */
  price: FilePrice | null;
  /** Día de la fila, también si no trae precio. */
  day: string | null;
  errors: string[];
  warnings: string[];
};
export type ParsedMarketOffer = {
  /** Clave estable: vendedor y producto, o anuncio y modelo. */
  key: string;
  title: string;
  brand: string | null;
  model: string | null;
  seller: string | null;
  phone: string | null;
  /** Particular (anuncio de Revolico): su nombre nunca puede ser el de una competencia. */
  privateSeller: boolean;
  province: string | null;
  note: string | null;
  condition: string | null;
  url: string | null;
  category: string | null;
  /** Su último precio es uno solo para varios modelos del anuncio: no se sabe de cuál es. */
  sharedPrice: boolean;
  /** Por fecha, sin fechas repetidas. `row`: posición en `rows`. */
  observations: (FilePrice & { row: number })[];
  /** Días en que se vio, con o sin precio. */
  days: string[];
};
export type ParsedMarketFile = {
  format: MarketFormat;
  sheets: string[];
  ignoredSheets: string[];
  /** Algún precio no dice su moneda: hay que preguntarla para todo el archivo. */
  needsCurrency: boolean;
  /** Tasa CUP por USD anotada en el archivo. Solo informa: se usa la de la empresa. */
  fileRate: string | null;
  rows: ParsedMarketRow[];
  offers: ParsedMarketOffer[];
};

// ---------- Celdas ----------
const clean = (v: Scalar): string => {
  if (v === null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  return String(v).normalize('NFC').replace(/[\p{Cc}\s]+/gu, ' ').trim();
};
/** Texto que se puede guardar en claro. Se tapa antes de cortar, para no partir un teléfono. */
const safe = (v: Scalar, max: number, field: 'text' | 'reference' = 'text') => maskPhones(clean(v), field).slice(0, max).trim() || null;

export type DayResult = { ok: true; day: string } | { ok: false; error: string };

/** Fecha de Excel, YYYY-MM-DD o D/M/AAAA cuando no puede leerse también como M/D. */
export function parseDay(v: Scalar): DayResult {
  const invalid = { ok: false, error: 'Falta la fecha o no es válida: usa una fecha de Excel o AAAA-MM-DD' } as const;
  if (typeof v === 'number' || typeof v === 'boolean') return invalid;
  const s = clean(v);
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}[\d:.Z]*)?$/.exec(s);
  if (iso) return isDay(iso[1]) ? { ok: true, day: iso[1] } : invalid;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (!m) return invalid;
  if (Number(m[1]) <= 12 && Number(m[2]) <= 12 && Number(m[1]) !== Number(m[2])) {
    return { ok: false, error: 'La fecha es ambigua (día/mes o mes/día): usa una fecha de Excel o AAAA-MM-DD' };
  }
  const day = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isDay(day) ? { ok: true, day } : invalid;
}

export type AmountResult = { ok: true; value: string | null; currency: string | null } | { ok: false; error: string };
const CURRENCY = 'USD|CUP|MLC|EUR';
const badAmount = (error: string) => ({ ok: false, error }) as const;

/** Importe de una celda. `value` null = sin precio (vacía, «–»). `currency`: solo si la celda la dice; «$» no la dice. */
export function parseAmount(v: Scalar): AmountResult {
  const notNumber = badAmount('El precio no es un número');
  if (v === null) return { ok: true, value: null, currency: null };
  let raw: string;
  let currency: string | null = null;
  if (typeof v === 'number') raw = String(v);
  else if (typeof v === 'string') {
    let s = clean(v).toUpperCase().replace(/US\$/g, 'USD');
    if (/^[–—-]*$/.test(s) || /^(?:SIN PRECIO|A CONSULTAR|SIN PRECIO \(A CONSULTAR\))$/.test(s)) return { ok: true, value: null, currency: null };
    const code = new RegExp(`^(${CURRENCY})(?![A-Z])|(?<![A-Z])(${CURRENCY})$`).exec(s);
    if (code) {
      currency = code[1] ?? code[2];
      s = s.replace(code[0], '').trim();
    }
    s = s.replace(/^\$ ?| ?\$$/, '');
    if (s.startsWith('-') && /\d/.test(s)) return badAmount('El precio no puede ser negativo');
    // Miles separados por espacios: solo en grupos de tres.
    if (/^\d{1,3}(?: \d{3})+(?:[.,]\d+)?$/.test(s)) s = s.replace(/ /g, '');
    else if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(s)) return badAmount(`El precio «${s}» es ambiguo (miles o decimales): escríbelo sin separador de miles o como número`);
    if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(s) || /^\d{1,3}(?:,\d{3}){2,}$/.test(s)) raw = s.replace(/,/g, '');
    else if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(s) || /^\d{1,3}(?:\.\d{3}){2,}$/.test(s)) raw = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d+(?:[.,]\d+)?$/.test(s)) raw = s.replace(',', '.');
    else return notNumber;
  } else return notNumber;
  if (raw.startsWith('-')) return badAmount('El precio no puede ser negativo');
  if (!/^\d{1,40}(?:\.\d{1,40})?$/.test(raw)) return notNumber;
  const amount = new Prisma.Decimal(raw);
  if (amount.isZero()) return badAmount('El precio es 0: déjalo vacío si no tiene precio');
  return { ok: true, value: amount.toFixed(4, Prisma.Decimal.ROUND_HALF_UP), currency };
}

// ---------- Cabeceras ----------
type Header = { sheet: XlsxSheet; row: number; cells: Scalar[]; labels: { name: string; col: number }[] };

function findHeader(sheet: XlsxSheet, required: string[]): Header | null {
  for (const { row, cells } of sheet.rows) {
    if (row > HEADER_SCAN_ROWS) break;
    const labels = cells.flatMap((v, col) => (typeof v === 'string' && v.length <= 100 ? [{ name: normalize(v), col }] : []));
    if (required.every((h) => labels.some((l) => l.name === h || l.name.startsWith(`${h} `)))) return { sheet, row, cells, labels };
  }
  return null;
}

/** Columna de un dato: la que se llama así o, si no, la única que empieza así («Precio (USD)»). */
function column(h: Header, name: string): number | undefined {
  const exact = h.labels.filter((l) => l.name === name);
  const found = exact.length > 0 ? exact : h.labels.filter((l) => l.name.startsWith(`${name} `));
  if (found.length > 1) throw new ImportFileError('IMPORT_AMBIGUOUS_COLUMNS', `Hay más de una columna de «${name}»: deja solo la que haya que leer`);
  return found[0]?.col;
}

function bodyRows(h: Header): XlsxRow[] {
  if (h.sheet.rowCount - h.row > MAX_MARKET_ROWS) throw new ImportFileError('IMPORT_TOO_MANY_ROWS', `El archivo tiene más de ${MAX_MARKET_ROWS} filas en una hoja: divídelo en varios`);
  if (!h.sheet.complete) throw new ImportFileError('IMPORT_TOO_LARGE', 'El archivo tiene demasiado texto: deja solo las hojas y columnas de precios');
  return h.sheet.rows.filter((r) => r.row > h.row);
}

// ---------- Filas y ofertas ----------
type Entry = Omit<ParsedMarketOffer, 'key' | 'observations' | 'days'>;

/** Reúne las filas de un archivo. La moneda que falta es la que haya dicho la persona para todo él. */
class FileBuilder {
  readonly rows: ParsedMarketRow[] = [];
  readonly offers = new Map<string, ParsedMarketOffer>();
  private readonly entries: { key: string; index: number; day: string; price: FilePrice | null; fields: Entry }[] = [];
  needsCurrency = false;

  constructor(
    private readonly fileCurrency: string | undefined,
    private readonly now: Date,
  ) {}

  addRow(sheet: string, row: number, title: string, key: string | null): ParsedMarketRow {
    const r: ParsedMarketRow = { sheet: maskPhones(sheet), row, title, key, price: null, day: null, errors: [], warnings: [] };
    this.rows.push(r);
    return r;
  }

  /** Moneda de un precio: lo que diga la celda y la columna, que no pueden contradecirse. */
  currency(row: ParsedMarketRow, cell: string | null, column: string | null): string | null {
    if (cell && column && cell !== column) {
      row.errors.push(`La celda del precio dice ${cell} y su columna ${column}: corrige una de las dos`);
      return null;
    }
    const currency = cell ?? column ?? this.fileCurrency ?? null;
    if (!currency) {
      this.needsCurrency = true;
      row.errors.push('Falta la moneda del precio: indícala en la fila o elige la de todo el archivo');
    }
    return currency;
  }

  /** Precio con las mismas reglas que el historial; si no vale, su motivo queda en la fila. */
  price(row: ParsedMarketRow, date: string, amount: string, currency: string): FilePrice | null {
    try {
      const ok = checkObservation({ amount, currency, date }, this.now);
      return { date: ok.day, amount: ok.amount.toFixed(4), currency: ok.currency };
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      row.errors.push(err.message);
      return null;
    }
  }

  /** El de reclamo de un particular no es un precio: se avisa y la oferta sigue sin él. */
  real(row: ParsedMarketRow, price: FilePrice | null, privateSeller: boolean): FilePrice | null {
    if (!price || !isBaitPrice(price, privateSeller)) return price;
    if (!row.warnings.includes(BAIT_WARNING)) row.warnings.push(BAIT_WARNING);
    return null;
  }

  /** Un día sin precio pasa las mismas comprobaciones de fecha. */
  validDay(row: ParsedMarketRow, date: string) {
    return this.price(row, date, '1', 'USD') !== null;
  }

  /** `row` es la última que se añadió con addRow. */
  add(row: ParsedMarketRow, day: string, price: FilePrice | null, fields: Entry) {
    row.day = day;
    row.price = price;
    this.entries.push({ key: row.key!, index: this.rows.length - 1, day, price, fields });
  }

  /** Une las filas en ofertas. Dos precios distintos el mismo día dejan fuera las dos filas. */
  build() {
    const byDay = new Map<string, (typeof this.entries)[number][]>();
    for (const e of this.entries) {
      if (!e.price) continue;
      const id = `${e.key}\n${e.day}`;
      const list = byDay.get(id);
      if (list) list.push(e);
      else byDay.set(id, [e]);
    }
    for (const list of byDay.values()) {
      if (new Set(list.map((e) => `${e.price!.amount} ${e.price!.currency}`)).size === 1) {
        for (const e of list.slice(1)) this.rows[e.index].warnings.push(`Repite el precio de la fila ${this.rows[list[0].index].row}`);
        continue;
      }
      const numbers = list.map((e) => this.rows[e.index].row);
      const which = `${numbers.slice(0, -1).slice(0, 5).join(', ')} y ${numbers.at(-1)}`;
      for (const e of list) this.rows[e.index].errors.push(`La misma oferta tiene precios distintos el mismo día (filas ${which}): deja uno`);
    }
    // La descripción es la de la fila más reciente.
    const good = this.entries.filter((e) => this.rows[e.index].errors.length === 0).sort((a, b) => a.day.localeCompare(b.day) || a.index - b.index);
    for (const e of good) {
      const o = this.offers.get(e.key) ?? { ...e.fields, key: e.key, observations: [], days: [] };
      const changed = o.condition && e.fields.condition && normalize(o.condition) !== normalize(e.fields.condition);
      if (changed) this.rows[e.index].warnings.push('La condición no es la misma que en la fecha anterior de esta oferta: comprueba que el precio es por lo mismo');
      Object.assign(o, e.fields, e.price ? {} : { sharedPrice: o.sharedPrice });
      if (!o.days.includes(e.day)) o.days.push(e.day);
      if (e.price && o.observations.at(-1)?.date !== e.day) o.observations.push({ ...e.price, row: e.index });
      this.offers.set(e.key, o);
    }
  }
}

/** Enlace que se puede guardar; si no, se avisa y se deja fuera. */
function webUrl(row: ParsedMarketRow, v: Scalar): string | null {
  const url = clean(v);
  if (!url) return null;
  if (url.length <= MAX_NOTE && isWebUrl(url)) return url;
  row.warnings.push('El enlace no es una página web o es de contacto: no se guarda');
  return null;
}

function parsePrecios(h: Header, evo: Header | null, b: FileBuilder) {
  const c = {
    fecha: column(h, 'fecha')!, producto: column(h, 'producto')!, vendedor: column(h, 'vendedor')!, precio: column(h, 'precio')!,
    moneda: column(h, 'moneda'), nota: column(h, 'nota'), condicion: column(h, 'condicion'), categoria: column(h, 'categoria'), enlace: column(h, 'enlace'),
  };
  const headerCurrency = new RegExp(`(?<![A-Z])(${CURRENCY})(?![A-Z])`).exec(clean(h.cells[c.precio]).toUpperCase().replace(/US\$/g, 'USD'))?.[1] ?? null;
  const get = (cells: Scalar[], col: number | undefined): Scalar => (col === undefined ? null : (cells[col] ?? null));
  const keyOf = (seller: string, product: string) => `${normalize(seller)}|${normalize(maskPhones(product))}`;

  /** Lo que comparten las dos hojas: producto y vendedor. */
  const start = (sheet: string, r: XlsxRow, productCol: number, sellerCol: number) => {
    const product = clean(get(r.cells, productCol));
    const seller = clean(get(r.cells, sellerCol));
    if (!product && !seller) return null;
    const title = safe(product, MAX_TITLE) ?? '';
    const row = b.addRow(sheet, r.row, title, normalize(product) && normalize(seller) ? keyOf(seller, product) : null);
    if (!normalize(product)) row.errors.push('Falta el producto');
    if (!normalize(seller)) row.errors.push('Falta el vendedor');
    if (product.length > MAX_TITLE) row.errors.push(`El producto supera ${MAX_TITLE} caracteres`);
    if (seller.length > 200) row.errors.push('El vendedor supera 200 caracteres');
    return { row, title, seller };
  };

  for (const r of bodyRows(h)) {
    const s = start(h.sheet.name, r, c.producto, c.vendedor);
    if (!s) continue;
    const { row, title, seller } = s;
    const date = parseDay(get(r.cells, c.fecha));
    if (!date.ok) row.errors.push(date.error);
    const amount = parseAmount(get(r.cells, c.precio));
    if (!amount.ok) row.errors.push(amount.error);
    const url = webUrl(row, get(r.cells, c.enlace));
    const cellCurrency = rowCurrency(row, get(r.cells, c.moneda), amount.ok && amount.value !== null);
    if (!date.ok || !amount.ok) continue;
    const privateSeller = isPrivateSeller({ seller, url });
    let price: FilePrice | null = null;
    if (amount.value !== null) {
      const currency = b.currency(row, amount.currency ?? cellCurrency, headerCurrency ?? cellCurrency);
      if (currency) price = b.real(row, b.price(row, date.day, amount.value, currency), privateSeller);
    } else if (b.validDay(row, date.day)) row.warnings.push('Sin precio: se anota la oferta, sin nada en su historial');
    if (row.errors.length > 0) continue;
    b.add(row, date.day, price, {
      title, brand: null, model: null, seller, phone: null, privateSeller, province: null, sharedPrice: false,
      note: safe(get(r.cells, c.nota), MAX_NOTE), condition: safe(get(r.cells, c.condicion), 200), url, category: safe(get(r.cells, c.categoria), 120),
    });
  }
  b.build();
  if (!evo) return;

  // Evolución: arrastra a cada fecha el último precio conocido. Repetir el anterior no
  // demuestra que ese día se viera, así que solo cuentan los precios que cambian.
  const dates = evolutionDates(evo);
  const cols = { producto: column(evo, 'producto')!, vendedor: column(evo, 'vendedor')! };
  const seen = new Map<string, number>();
  const body = bodyRows(evo);
  if (body.length * dates.length > MAX_EVOLUTION_CELLS) throw new ImportFileError('IMPORT_TOO_MANY_ROWS', 'La evolución tiene demasiadas filas y fechas: divídela');
  for (const r of body) {
    const s = start(evo.sheet.name, r, cols.producto, cols.vendedor);
    if (!s) continue;
    const { row, title, seller } = s;
    if (row.errors.length > 0) continue;
    const first = seen.get(row.key!);
    if (first !== undefined) {
      row.errors.push(`Producto y vendedor repetidos en esta hoja (fila ${first})`);
      continue;
    }
    seen.set(row.key!, r.row);
    const offer = b.offers.get(row.key!);
    const known = offer?.observations ?? [];
    const privateSeller = offer?.privateSeller ?? isPrivateSeller({ seller });
    const byDate = new Map(known.map((o) => [o.date, o]));
    // Sin moneda en la hoja: la de los precios de esa oferta, si es una sola.
    const used = new Set(known.map((o) => o.currency));
    const column = headerCurrency ?? (used.size === 1 ? [...used][0] : null);
    const added: (FilePrice & { row: number })[] = [];
    const index = b.rows.length - 1;
    let previous: FilePrice | null = null;
    let next = 0;
    for (const { col, date } of dates) {
      for (; next < known.length && known[next].date < date; next++) if (!previous || known[next].date > previous.date) previous = known[next];
      const amount = parseAmount(get(r.cells, col));
      if (!amount.ok) row.errors.push(`${date}: ${amount.error}`);
      if (!amount.ok || amount.value === null) continue;
      const currency = b.currency(row, amount.currency, column);
      if (!currency) break;
      if (!b.real(row, { date, amount: amount.value, currency }, privateSeller)) continue;
      const same = (o: FilePrice) => o.amount === amount.value && o.currency === currency;
      const inPrices = byDate.get(date);
      if (inPrices && !same(inPrices)) row.errors.push(`El precio del ${date} no es el de la hoja de precios (fila ${b.rows[inPrices.row].row}): corrige uno`);
      if (inPrices || (previous && same(previous))) continue;
      const price = b.price(row, date, amount.value, currency);
      if (!price) break;
      added.push({ ...price, row: index });
      previous = price;
    }
    if (row.errors.length > 0) continue;
    const last = added.at(-1);
    row.day = last?.date ?? null;
    row.price = last ? { date: last.date, amount: last.amount, currency: last.currency } : null;
    if (added.length === 0) {
      row.warnings.push(offer ? 'Sus precios ya están en la hoja de precios' : 'No tiene ningún precio');
      continue;
    }
    const target = offer ?? {
      key: row.key!, title, brand: null, model: null, seller, phone: null, privateSeller, province: null, sharedPrice: false,
      note: null, condition: null, url: null, category: null, observations: [], days: [],
    };
    target.observations = [...target.observations, ...added].sort((x, y) => x.date.localeCompare(y.date));
    target.days = [...new Set([...target.days, ...added.map((o) => o.date)])].sort();
    b.offers.set(target.key, target);
  }
}

function evolutionDates(evo: Header): { col: number; date: string }[] {
  const dates: { col: number; date: string }[] = [];
  evo.cells.forEach((v, col) => {
    if (!(v instanceof Date) && !(typeof v === 'string' && /^\s*\d[\d/.\-\s:T]*$/.test(v))) return;
    const day = parseDay(v);
    if (!day.ok) throw new ImportFileError('IMPORT_AMBIGUOUS_COLUMNS', `Una fecha de la cabecera de la evolución no es válida o es ambigua (columna ${col + 1}): usa fechas de Excel`);
    if (dates.some((d) => d.date === day.day)) throw new ImportFileError('IMPORT_AMBIGUOUS_COLUMNS', `La fecha ${day.day} está dos veces en la cabecera de la evolución`);
    dates.push({ col, date: day.day });
  });
  return dates.sort((a, b) => a.date.localeCompare(b.date));
}

/** Moneda de la columna Moneda. Vacía o «$» = no la dice. */
function rowCurrency(row: ParsedMarketRow, v: Scalar, needed: boolean): string | null {
  const s = clean(v).toUpperCase().replace(/^US\$$/, 'USD');
  if (!needed || s === '' || s === '$') return null;
  if (/^[A-Z]{3}$/.test(s)) return s;
  row.errors.push('La moneda no es válida: usa un código de 3 letras, como USD o CUP');
  return null;
}

function parseRevolico(h: Header, b: FileBuilder) {
  const c = {
    marca: column(h, 'marca')!, modelo: column(h, 'modelo')!, precio: column(h, 'precio')!, anuncio: column(h, 'anuncio')!,
    moneda: column(h, 'moneda'), origen: column(h, 'origen del precio'), fecha: column(h, 'fecha anuncio') ?? column(h, 'fecha'),
    municipio: column(h, 'municipio'), telefono: column(h, 'telefono'), vendedor: column(h, 'vendedor'), condicion: column(h, 'condicion'),
  };
  if (c.fecha === undefined) throw new ImportFileError('IMPORT_UNKNOWN_FORMAT', 'Falta la columna «Fecha anuncio»');
  for (const { row: number, cells } of bodyRows(h)) {
    const get = (col: number | undefined): Scalar => (col === undefined ? null : (cells[col] ?? null));
    const brand = safe(get(c.marca), 80);
    const model = safe(get(c.modelo), 120, 'reference');
    const ad = clean(get(c.anuncio));
    if (!brand && !model && !ad) continue;
    const title = [brand, model].filter(Boolean).join(' ');
    const row = b.addRow(h.sheet.name, number, title, ad && model ? `${ad}:${normalize(title).replace(/ /g, '-')}` : null);
    if (!model) row.errors.push('Falta el modelo');
    if (!ad) row.errors.push('Falta el anuncio');
    const date = parseDay(get(c.fecha));
    if (!date.ok) row.errors.push(date.error);
    const amount = parseAmount(get(c.precio));
    if (!amount.ok) row.errors.push(amount.error);
    const origin = safe(get(c.origen), 200);
    if (amount.ok && amount.value !== null && origin && normalize(origin).startsWith('sin precio')) row.errors.push('El origen dice «sin precio», pero la fila trae uno: corrige uno de los dos');
    const column = rowCurrency(row, get(c.moneda), amount.ok && amount.value !== null);
    if (row.errors.length > 0 || !date.ok || !amount.ok) continue;
    let price: FilePrice | null = null;
    if (amount.value !== null) {
      const currency = b.currency(row, amount.currency, column);
      if (currency) price = b.real(row, b.price(row, date.day, amount.value, currency), true);
    } else if (b.validDay(row, date.day)) row.warnings.push('Sin precio: se anota la oferta, sin nada en su historial');
    if (row.errors.length > 0) continue;
    const sharedPrice = price !== null && normalize(origin ?? '').startsWith('precio unico');
    if (sharedPrice) row.warnings.push(SHARED_WARNING);
    const phone = clean(get(c.telefono)).slice(0, 40);
    b.add(row, date.day, price, {
      title, brand, model, seller: clean(get(c.vendedor)).slice(0, 200) || null, phone: phone.replace(/\D/g, '').length >= 6 ? phone : null, privateSeller: true,
      province: safe(get(c.municipio), 120), note: origin && `Origen del precio: ${origin}`, condition: safe(get(c.condicion), 200), url: isWebUrl(ad) ? ad : null, category: null, sharedPrice,
    });
    if (phone && phone.replace(/\D/g, '').length < 6) row.warnings.push('El teléfono no es válido: no se guarda');
  }
  b.build();
}

/** Tasa CUP por USD de la hoja de resumen: la primera fila con «tasa» y un número. */
function findFileRate(sheets: XlsxSheet[]): string | null {
  for (const sheet of sheets) {
    for (const { row, cells } of sheet.rows) {
      if (row > HEADER_SCAN_ROWS) break;
      if (!cells.some((v) => typeof v === 'string' && normalize(v).startsWith('tasa'))) continue;
      const rate = cells.find((v): v is number => typeof v === 'number' && v > 1);
      if (rate !== undefined) return new Prisma.Decimal(String(rate)).toFixed(4);
    }
  }
  return null;
}

/** `currency`: la que la persona ha dicho para los precios del archivo que no la llevan. */
export async function parseMarketXlsx(buffer: Buffer, opts: { currency?: string; now?: Date } = {}): Promise<ParsedMarketFile> {
  const all = await readXlsx(buffer, { maxRows: HEADER_SCAN_ROWS + MAX_MARKET_ROWS, maxColumns: MAX_COLUMNS });
  const sheets = all.filter((s) => !s.hidden);
  const b = new FileBuilder(opts.currency, opts.now ?? new Date());
  const find = (required: string[]) => sheets.map((s) => findHeader(s, required)).find((h) => h !== null) ?? null;
  const ads = find(['marca', 'modelo', 'precio', 'anuncio']);
  const main = ads ?? find(['fecha', 'producto', 'vendedor', 'precio']);
  if (!main) {
    if (sheets.some((s) => !s.complete && s.rows.length < s.rowCount && s.rowCount <= HEADER_SCAN_ROWS + MAX_MARKET_ROWS)) throw new ImportFileError('IMPORT_TOO_LARGE', 'El archivo tiene demasiado texto: deja solo las hojas y columnas de precios');
    throw new ImportFileError(
      'IMPORT_UNKNOWN_FORMAT',
      'No se reconoce el archivo. Hacen falta las columnas Fecha, Producto, Vendedor y Precio, o bien Marca, Modelo, Precio, Moneda, Fecha anuncio y Anuncio, en una hoja visible',
    );
  }
  const used = [main];
  if (ads) parseRevolico(ads, b);
  else {
    const evo = sheets.filter((s) => s !== main.sheet).map((s) => findHeader(s, ['producto', 'vendedor'])).find((h) => h !== null && evolutionDates(h).length > 0) ?? null;
    if (evo) used.push(evo);
    if (evo && evo.cells.length >= MAX_COLUMNS) throw new ImportFileError('IMPORT_TOO_MANY_ROWS', `La evolución tiene más de ${MAX_MARKET_DAYS} fechas: divídela`);
    parsePrecios(main, evo, b);
  }
  const offers = [...b.offers.values()];
  if (new Set(offers.flatMap((o) => o.days)).size > MAX_MARKET_DAYS) throw new ImportFileError('IMPORT_TOO_MANY_ROWS', `El archivo tiene más de ${MAX_MARKET_DAYS} fechas distintas: divídelo`);
  if (offers.reduce((n, o) => n + o.observations.length, 0) > MAX_MARKET_PRICES) throw new ImportFileError('IMPORT_TOO_MANY_ROWS', `El archivo tiene más de ${MAX_MARKET_PRICES} precios: divídelo`);
  return {
    format: ads ? 'REVOLICO' : 'PRECIOS',
    sheets: used.map((h) => maskPhones(h.sheet.name)),
    ignoredSheets: all.filter((s) => !used.some((h) => h.sheet === s)).map((s) => maskPhones(s.name)),
    needsCurrency: b.needsCurrency,
    fileRate: ads ? findFileRate(sheets) : null,
    rows: b.rows,
    offers,
  };
}
