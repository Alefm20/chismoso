// Lector del Excel (.xlsx) de productos con exceljs.
// El contenido del archivo es un DATO: nunca se evalúa nada. De una celda con
// fórmula solo se toma el resultado guardado; si no lo hay, la celda está
// vacía. Busca la cabecera en las primeras filas de cada hoja; las columnas que
// no conoce (precios, costos, notas) no se leen.
import type ExcelJS from 'exceljs';
import { cellValue, ImportFileError, loadXlsx, type Scalar } from '../../core/files/xlsx.js';
import { Prisma } from '../../generated/prisma/client.js';

export const MAX_IMPORT_ROWS = 5000;
const HEADER_SCAN_ROWS = 30;
const CONTROL = /\p{Cc}/u;
const MAX_SKU = 64;
const MAX_NAME = 300;
const GENERATED_SKU_LENGTH = 40;
export { cellValue, ImportFileError };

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

function text(value: Scalar): string {
  if (value === null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).normalize('NFC').replace(/\s+/g, ' ').trim();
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

function findHeader(ws: ExcelJS.Worksheet): { row: number; cols: Partial<Record<keyof ImportColumns, { col: number; label: string }>> } | null {
  const last = Math.min(ws.rowCount, HEADER_SCAN_ROWS);
  for (let r = 1; r <= last; r++) {
    const cols: Partial<Record<keyof ImportColumns, { col: number; label: string }>> = {};
    ws.getRow(r).eachCell((cell, col) => {
      const v = cellValue(cell.value);
      if (typeof v !== 'string') return;
      const n = normalize(v);
      for (const key of Object.keys(HEADERS) as (keyof ImportColumns)[]) {
        if (!cols[key] && HEADERS[key].includes(n)) cols[key] = { col, label: v.trim() };
      }
    });
    if (cols.name && (cols.sku || cols.stock)) return { row: r, cols };
  }
  return null;
}

export async function parseProductsXlsx(buffer: Buffer): Promise<ParsedImport> {
  const wb = await loadXlsx(buffer);
  for (const ws of wb.worksheets) {
    const header = findHeader(ws);
    if (!header) continue;
    const { name, sku, stock } = header.cols;
    if (ws.rowCount - header.row > MAX_IMPORT_ROWS) {
      throw new ImportFileError('IMPORT_TOO_MANY_ROWS', `El archivo tiene más de ${MAX_IMPORT_ROWS} filas`);
    }
    const rows: ParsedImportRow[] = [];
    const firstRowOfSku = new Map<string, number>();
    for (let r = header.row + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const nameText = text(cellValue(row.getCell(name!.col).value));
      const skuText = sku ? text(cellValue(row.getCell(sku.col).value)) : '';
      if (!nameText && !skuText) continue;
      const errors: string[] = [];
      if (!nameText) errors.push('Falta el nombre');
      else if (nameText.length > MAX_NAME) errors.push(`El nombre supera ${MAX_NAME} caracteres`);
      else if (CONTROL.test(nameText)) errors.push('El nombre tiene caracteres no válidos');
      const finalSku = sku ? skuText : generatedSku(nameText);
      if (!finalSku) errors.push('Falta el SKU');
      else if (finalSku.length > MAX_SKU) errors.push(`El SKU supera ${MAX_SKU} caracteres`);
      else if (CONTROL.test(finalSku)) errors.push('El SKU tiene caracteres no válidos');
      const qty = stock ? parseQuantity(cellValue(row.getCell(stock.col).value)) : ({ ok: true, value: '0.0000' } as const);
      if (!qty.ok) errors.push(qty.error);
      if (finalSku) {
        const key = finalSku.toUpperCase();
        const first = firstRowOfSku.get(key);
        if (first !== undefined) errors.push(`SKU repetido en el archivo (fila ${first})`);
        else firstRowOfSku.set(key, r);
      }
      rows.push({ row: r, sku: finalSku, name: nameText, stockOnHand: qty.ok ? qty.value : '0.0000', skuGenerated: !sku, errors });
    }
    const columns: ImportColumns = { name: name!.label, ...(sku ? { sku: sku.label } : {}), ...(stock ? { stock: stock.label } : {}) };
    return { sheet: ws.name, headerRow: header.row, columns, rows };
  }
  throw new ImportFileError('IMPORT_NO_HEADER', 'No se encontró una cabecera con Nombre y SKU o stock en las primeras filas');
}

export type MasterCandidate = { id: string; brand: string; model: string; aliases: string[] };
export type SuggestedMatch = { masterProductId: string; brand: string; model: string; by: 'marca+modelo' | 'alias' };

const containsWords = (haystack: string, needle: string) => needle.length >= 2 && ` ${haystack} `.includes(` ${needle} `);

/**
 * Buscador del maestro sugerido para un nombre: primero marca+modelo (palabras
 * completas), luego alias; gana el más largo. Modelos y alias van en un índice y se
 * busca en él cada tramo de palabras del nombre, sin recorrer los maestros por fila.
 */
export function createMatcher(masters: readonly MasterCandidate[]): (name: string) => SuggestedMatch | null {
  type Entry = { m: MasterCandidate; brand: string | null; score: number };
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

export const suggestMatch = (name: string, masters: readonly MasterCandidate[]) => createMatcher(masters)(name);
