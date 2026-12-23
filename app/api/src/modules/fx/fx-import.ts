// Lectura de la importación de tasas: CSV (fecha,desde,hasta,tasa) o .xlsx en
// base64 (exceljs con la protección contra bombas zip de core/files/xlsx; primera
// hoja visible, cabecera en la primera fila no vacía). El archivo es un dato: de una
// fórmula solo se toma el resultado guardado.
import { unprocessable } from '../../core/errors/app-error.js';
import { cellValue, ImportFileError, loadXlsx, type Scalar } from '../../core/files/xlsx.js';
import { isDay } from './exchange-rate.service.js';
import { cupOriginError, dateRangeError, type RuleError } from './fx-rules.js';
import type { ImportRow } from './fx.schemas.js';

export const MAX_ROWS = 5000;

// En un CSV con punto y coma, o en una celda de texto de Excel, «1,234» y «1.234»
// pueden ser miles o decimales.
const AMBIGUOUS_RATE = /^[1-9]\d{0,2}[.,]\d{3}$/;

export type ParsedRow = Omit<ImportRow, 'status' | 'storedRate'> & { ok: boolean };

const filled = (cells: string[]) => cells.filter((c) => c.trim() !== '').length;

const REQUIRED = ['date', 'from', 'to', 'rate'] as const;
type Column = (typeof REQUIRED)[number];
const HEADERS: Record<string, Column> = {
  fecha: 'date', date: 'date', desde: 'from', from: 'from', hasta: 'to', to: 'to', tasa: 'rate', rate: 'rate',
};

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === sep && !quoted) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** `numeric`: índices de las celdas que en Excel son números, no texto. */
type BodyRow = { line: number; cells: string[]; numeric?: Set<number> };

/** Valida las filas ya separadas en celdas (texto). */
function parseRateCells(headerCells: string[], body: Iterable<BodyRow>, { csv, decimalComma }: { csv: boolean; decimalComma: boolean }, now: Date): ParsedRow[] {
  const header = headerCells.map((h) => HEADERS[h.trim().toLowerCase()]);
  for (const col of REQUIRED) {
    if (!header.includes(col)) throw unprocessable('FX_IMPORT_COLUMNS', 'Faltan columnas: se esperan fecha, desde, hasta y tasa');
    if (header.indexOf(col) !== header.lastIndexOf(col)) {
      throw unprocessable('FX_IMPORT_COLUMNS', 'Hay una columna repetida: deja una sola de fecha, desde, hasta y tasa');
    }
  }
  const at = Object.fromEntries(REQUIRED.map((col) => [col, header.indexOf(col)])) as Record<Column, number>;
  const headerFilled = filled(headerCells);
  const rows: ParsedRow[] = [];
  for (const { line, cells, numeric } of body) {
    if (cells.every((c) => c.trim() === '')) continue;
    if (rows.length >= MAX_ROWS) throw unprocessable('FX_IMPORT_TOO_LARGE', `Máximo ${MAX_ROWS} filas por importación`);
    const get = (col: Column) => (cells[at[col]] ?? '').trim();
    const date = get('date');
    const from = get('from').toUpperCase();
    const to = get('to').toUpperCase();
    const rate = decimalComma ? get('rate').replace(',', '.') : get('rate');
    const error = ((): RuleError | null => {
      // Una coma decimal en un CSV separado por comas parte la tasa en dos celdas: 300,5 se leería 300.
      // La segunda condición cubre «300,5,» cuando la cabecera tiene una columna más, como nota.
      if (filled(cells) > headerFilled || (csv && cells.length > headerCells.length && filled(cells) > REQUIRED.length)) {
        return ['FX_ROW_CELLS', 'La fila tiene más celdas que la cabecera. Escribe los decimales con punto (300.5) o separa las columnas con punto y coma para usar coma (300,5)'];
      }
      if (!isDay(date)) return ['FX_INVALID_DATE', 'Fecha no válida (YYYY-MM-DD)'];
      const range = dateRangeError(date, now);
      if (range) return range;
      if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return ['FX_INVALID_CURRENCY', 'Moneda no válida (código ISO de 3 letras)'];
      if (from === to) return ['FX_SAME_CURRENCY', 'Las monedas deben ser distintas'];
      const cup = cupOriginError(from, to);
      if (cup) return cup;
      if (decimalComma && AMBIGUOUS_RATE.test(get('rate'))) return ['FX_AMBIGUOUS_RATE', 'Tasa ambigua: escribe 1234 o 1,2340 para distinguir miles de decimales'];
      if (!csv && !numeric?.has(at.rate) && AMBIGUOUS_RATE.test(rate)) {
        return ['FX_AMBIGUOUS_RATE', 'Tasa ambigua: la celda es texto. Conviértela en número o escribe 1234 o 1.2340 para distinguir miles de decimales'];
      }
      if (!/^\d{1,14}(\.\d{1,4})?$/.test(rate) || !/[1-9]/.test(rate)) return ['FX_INVALID_RATE', 'Tasa no válida (> 0, hasta 4 decimales)'];
      return null;
    })();
    rows.push({ line, date: date || null, from: from || null, to: to || null, rate: rate || null, errorCode: error?.[0] ?? null, error: error?.[1] ?? null, ok: error === null });
  }
  if (rows.length === 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo no tiene filas');
  return rows;
}

/** Acepta coma o punto y coma como separador; la tasa con punto o coma decimal. */
export function parseRatesCsv(text: string, now = new Date()): ParsedRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => l.trim() !== '');
  if (headerIdx < 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo está vacío');
  const sep = lines[headerIdx].includes(';') ? ';' : ',';
  const body = lines.slice(headerIdx + 1).map((l, i) => ({ line: headerIdx + i + 2, cells: l.trim() === '' ? [] : splitLine(l, sep) }));
  return parseRateCells(splitLine(lines[headerIdx], sep), body, { csv: true, decimalComma: sep === ';' }, now);
}

/** Celda de Excel -> texto: fechas a YYYY-MM-DD (UTC), números tal cual. */
function cellText(v: Scalar): string {
  if (v === null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? 'fecha fuera de rango' : v.toISOString().slice(0, 10);
  return String(v).trim();
}

export const MAX_XLSX_BYTES = 1_500_000;

/** .xlsx en base64: primera hoja visible, cabecera en la primera fila no vacía. */
export async function parseRatesXlsx(base64: string, now = new Date()): Promise<ParsedRow[]> {
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo está vacío');
  if (buffer.length > MAX_XLSX_BYTES) throw unprocessable('IMPORT_TOO_LARGE', 'El archivo es demasiado grande');
  let wb;
  try {
    wb = await loadXlsx(buffer);
  } catch (err) {
    if (err instanceof ImportFileError) throw unprocessable(err.code, err.message);
    throw err;
  }
  const ws = wb.worksheets.find((w) => w.state !== 'hidden' && w.state !== 'veryHidden');
  if (!ws) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo no tiene hojas visibles');
  if (ws.rowCount > MAX_ROWS + 50) throw unprocessable('FX_IMPORT_TOO_LARGE', `Máximo ${MAX_ROWS} filas por importación`);
  const rows: BodyRow[] = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const cells: string[] = [];
    const numeric = new Set<number>();
    for (let c = 1; c <= Math.min(row.cellCount, 20); c++) {
      const value = cellValue(row.getCell(c).value);
      if (typeof value === 'number') numeric.add(c - 1);
      cells.push(cellText(value));
    }
    rows.push({ line: r, cells, numeric });
  }
  const headerIdx = rows.findIndex((r) => r.cells.some((c) => c !== ''));
  if (headerIdx < 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo está vacío');
  return parseRateCells(rows[headerIdx].cells, rows.slice(headerIdx + 1), { csv: false, decimalComma: false }, now);
}

export async function parseRatesFile(format: 'csv' | 'xlsx', content: string, now = new Date()): Promise<ParsedRow[]> {
  return format === 'xlsx' ? parseRatesXlsx(content, now) : parseRatesCsv(content, now);
}
