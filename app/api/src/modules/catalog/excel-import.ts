// Lector del Excel (.xlsx) de productos: interpreta las celdas que devuelve
// core/files/xlsx.
// El contenido del archivo es un DATO: nunca se evalúa nada. De una celda con
// fórmula solo se toma el resultado guardado; si no lo hay, la celda está
// vacía. Busca la cabecera en las primeras filas de cada hoja; las columnas que
// no conoce (precios, costos, notas) no se leen.
import { ImportFileError, MAX_CELL_TEXT, readXlsx, type Scalar, type XlsxSheet } from '../../core/files/xlsx.js';
import { Prisma } from '../../generated/prisma/client.js';

export const MAX_IMPORT_ROWS = 5000;
const HEADER_SCAN_ROWS = 30;
const CONTROL = /\p{Cc}/u;
const MAX_SKU = 64;
const MAX_NAME = 300;
const GENERATED_SKU_LENGTH = 40;
/** Texto más largo que puede ser una cabecera. */
const MAX_LABEL = 100;
/** Columnas en las que se buscan nombre, SKU y stock. */
const MAX_COLUMNS = 256;
export { ImportFileError };

const MAX_QTY = new Prisma.Decimal('99999999999999.9999'); // Decimal(18,4)

export type ImportColumns = { name: string; sku?: string; stock?: string };

export type ParsedImportRow = {
  /** Número de fila en la hoja (1 = primera fila). */
  row: number;
  sku: string;
  name: string;
  /** Decimal(18,4) como string. */
  stockOnHand: string;
  /** El archivo no trae columna SKU: se generó desde el nombre. */
  skuGenerated: boolean;
  errors: string[];
};

export type ParsedImport = { sheet: string; headerRow: number; columns: ImportColumns; rows: ParsedImportRow[] };

const isBadDate = (value: Scalar) => value instanceof Date && Number.isNaN(value.getTime());

/** Texto de una celda. `tooLong`: pasa de `max` o llegó cortada; entonces solo se conserva el principio. */
function text(value: Scalar, max: number): { text: string; tooLong: boolean } {
  if (value === null) return { text: '', tooLong: false };
  if (value instanceof Date) return { text: isBadDate(value) ? 'fecha no válida' : value.toISOString().slice(0, 10), tooLong: false };
  const raw = String(value);
  const clean = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (raw.length <= MAX_CELL_TEXT && clean.length <= max) return { text: clean, tooLong: false };
  return { text: `${clean.slice(0, max)}…`, tooLong: true };
}

export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const HEADERS: Record<keyof ImportColumns, string[]> = {
  name: ['nombre', 'articulo', 'articulo y compatibilidad', 'producto', 'descripcion', 'nombre del producto'],
  sku: ['sku', 'codigo', 'referencia', 'ref', 'cod'],
  stock: ['disp en almacen', 'disponibilidad inmediata', 'stock', 'existencia', 'existencias', 'cantidad', 'inventario'],
};

export type QuantityResult = { ok: true; value: string } | { ok: false; error: string };

/** Stock: número o texto numérico (1,300.50 · 2,5); vacío o «-» = 0. */
export function parseQuantity(value: Scalar): QuantityResult {
  let raw: string;
  if (value === null) return { ok: true, value: '0.0000' };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { ok: false, error: 'El stock no es un número' };
    raw = String(value);
  } else if (typeof value === 'string') {
    const s = value.replace(/\s/g, '');
    if (s === '' || s === '-') return { ok: true, value: '0.0000' };
    if (!/^-?[\d.,]+$/.test(s)) return { ok: false, error: 'El stock no es un número' };
    if (s.includes(',') && s.includes('.')) raw = s.replace(/,/g, '');
    else if (/^-?\d{1,3}(,\d{3})+$/.test(s)) raw = s.replace(/,/g, '');
    else raw = s.replace(',', '.');
  } else {
    return { ok: false, error: 'El stock no es un número' };
  }
  let d: Prisma.Decimal;
  try {
    d = new Prisma.Decimal(raw);
  } catch {
    return { ok: false, error: 'El stock no es un número' };
  }
  if (d.isNegative() && !d.isZero()) return { ok: false, error: 'El stock no puede ser negativo' };
  const rounded = d.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  if (rounded.greaterThan(MAX_QTY)) return { ok: false, error: 'El stock es demasiado grande' };
  return { ok: true, value: rounded.toFixed(4) };
}

function generatedSku(name: string): string {
  return normalize(name).toUpperCase().replace(/ /g, '-').slice(0, GENERATED_SKU_LENGTH).replace(/-+$/, '');
}

type Header = { row: number; cols: Partial<Record<keyof ImportColumns, { col: number; label: string }>> };

function findHeader(sheet: XlsxSheet): Header | null {
  for (const { row, cells } of sheet.rows) {
    if (row > HEADER_SCAN_ROWS) break;
    const cols: Header['cols'] = {};
    cells.forEach((v, col) => {
      if (typeof v !== 'string' || v.length > MAX_LABEL) return;
      const n = normalize(v);
      for (const key of Object.keys(HEADERS) as (keyof ImportColumns)[]) {
        if (!cols[key] && HEADERS[key].includes(n)) cols[key] = { col, label: v.trim() };
      }
    });
    if (cols.name && (cols.sku || cols.stock)) return { row, cols };
  }
  return null;
}

const tooMuchText = () => new ImportFileError('IMPORT_TOO_LARGE', 'El archivo tiene demasiado texto: deja solo la hoja y las columnas de productos');

export async function parseProductsXlsx(buffer: Buffer): Promise<ParsedImport> {
  const sheets = await readXlsx(buffer, { maxRows: HEADER_SCAN_ROWS + MAX_IMPORT_ROWS, maxColumns: MAX_COLUMNS });
  for (const sheet of sheets) {
    const header = findHeader(sheet);
    if (!header) continue;
    const { name, sku, stock } = header.cols;
    if (sheet.rowCount - header.row > MAX_IMPORT_ROWS) {
      throw new ImportFileError('IMPORT_TOO_MANY_ROWS', `El archivo tiene más de ${MAX_IMPORT_ROWS} filas`);
    }
    if (!sheet.complete) throw tooMuchText();
    const rows: ParsedImportRow[] = [];
    const firstRowOfSku = new Map<string, number>();
    for (const { row: r, cells } of sheet.rows) {
      if (r <= header.row) continue;
      const nameCell = cells[name!.col] ?? null;
      const { text: nameText, tooLong: longName } = text(nameCell, MAX_NAME);
      const { text: skuText, tooLong: longSku } = text(sku ? (cells[sku.col] ?? null) : null, MAX_SKU);
      if (!nameText && !skuText) continue;
      const errors: string[] = [];
      if (!nameText) errors.push('Falta el nombre');
      else if (isBadDate(nameCell)) errors.push('El nombre es una fecha que no existe');
      else if (longName) errors.push(`El nombre supera ${MAX_NAME} caracteres`);
      else if (CONTROL.test(nameText)) errors.push('El nombre tiene caracteres no válidos');
      const finalSku = sku ? skuText : generatedSku(nameText);
      if (!finalSku) errors.push('Falta el SKU');
      else if (longSku) errors.push(`El SKU supera ${MAX_SKU} caracteres`);
      else if (CONTROL.test(finalSku)) errors.push('El SKU tiene caracteres no válidos');
      const qty = stock ? parseQuantity(cells[stock.col] ?? null) : ({ ok: true, value: '0.0000' } as const);
      if (!qty.ok) errors.push(qty.error);
      if (finalSku && !longSku) {
        const key = finalSku.toUpperCase();
        const first = firstRowOfSku.get(key);
        if (first !== undefined) errors.push(`SKU repetido en el archivo (fila ${first})`);
        else firstRowOfSku.set(key, r);
      }
      rows.push({ row: r, sku: finalSku, name: nameText, stockOnHand: qty.ok ? qty.value : '0.0000', skuGenerated: !sku, errors });
    }
    const columns: ImportColumns = { name: name!.label, ...(sku ? { sku: sku.label } : {}), ...(stock ? { stock: stock.label } : {}) };
    return { sheet: sheet.name, headerRow: header.row, columns, rows };
  }
  // Si alguna hoja no cupo entera, la cabecera puede estar en lo que no se leyó.
  if (sheets.some((s) => !s.complete && s.rowCount <= HEADER_SCAN_ROWS + MAX_IMPORT_ROWS)) throw tooMuchText();
  throw new ImportFileError('IMPORT_NO_HEADER', 'No se encontró una cabecera con Nombre y SKU o stock en las primeras filas');
}

export type MasterRef = { id: string; brand: string; model: string; aliases: string[] };
export type SuggestedMatch = { masterProductId: string; brand: string; model: string; by: 'marca+modelo' | 'alias' };

const containsWords = (haystack: string, needle: string) => needle.length >= 2 && ` ${haystack} `.includes(` ${needle} `);

/**
 * Buscador del maestro sugerido para un nombre: primero marca+modelo (palabras
 * completas), luego alias; gana el más largo. Modelos y alias van en un índice y se
 * busca en él cada tramo de palabras del nombre, sin recorrer los maestros por fila.
 */
export function createMatcher(masters: readonly MasterRef[]): (name: string) => SuggestedMatch | null {
  type Entry = { m: MasterRef; brand: string | null; score: number };
  const index = new Map<string, Entry[]>();
  let longest = 0; // palabras del modelo o alias más largo
  const add = (phrase: string, entry: Entry) => {
    const list = index.get(phrase);
    if (list) list.push(entry);
    else index.set(phrase, [entry]);
    longest = Math.max(longest, phrase.split(' ').length);
  };
  for (const m of masters) {
    const model = normalize(m.model);
    if (model.length >= 2) add(model, { m, brand: normalize(m.brand), score: 1000 + model.length });
    for (const alias of m.aliases) {
      const phrase = normalize(alias);
      if (phrase.length >= 3) add(phrase, { m, brand: null, score: phrase.length });
    }
  }
  return (name) => {
    const hay = normalize(name);
    const words = hay.split(' ');
    let best: Entry | null = null;
    for (let from = 0; from < words.length; from++) {
      let phrase = '';
      for (let to = from; to < Math.min(words.length, from + longest); to++) {
        phrase = phrase ? `${phrase} ${words[to]}` : words[to];
        for (const e of index.get(phrase) ?? []) {
          if ((!best || e.score > best.score) && (e.brand === null || containsWords(hay, e.brand))) best = e;
        }
      }
    }
    return best && { masterProductId: best.m.id, brand: best.m.brand, model: best.m.model, by: best.brand === null ? 'alias' : 'marca+modelo' };
  };
}

export const suggestMatch = (name: string, masters: readonly MasterRef[]) => createMatcher(masters)(name);
