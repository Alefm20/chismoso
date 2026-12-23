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
const MAX_CELL = 40;

/**
 * Texto de una celda, sin espacios alrededor. Una fecha, moneda o tasa cabe de sobra
 * en 40 caracteres: lo que pase se corta antes de tocarlo y con «…» al final, para
 * que nunca valga como otra tasa (300 y 60 espacios y un 5 no puede quedar en 300).
 */
const cellOf = (text: string) => (text.length > MAX_CELL ? `${text.slice(0, MAX_CELL)}…` : text.trim());

// En un CSV con punto y coma, o en una celda de texto de Excel, «1,234» y «1.234»
// pueden ser miles o decimales.
const AMBIGUOUS_RATE = /^[1-9]\d{0,2}[.,]\d{3}$/;

export type ParsedRow = Omit<ImportRow, 'status' | 'storedRate'> & { ok: boolean };

const filled = (cells: string[]) => cells.filter((c) => c !== '').length;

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
    } else if (cur.length <= MAX_CELL) cur += c;
  }
  out.push(cur);
  return out.map(cellOf);
}

/** `numeric`: índices de las celdas que en Excel son números, no texto. */
type BodyRow = { line: number; cells: string[]; numeric?: Set<number> };

/** Valida las filas ya separadas en celdas (texto). */
function parseRateCells(headerCells: string[], body: Iterable<BodyRow>, { csv, decimalComma }: { csv: boolean; decimalComma: boolean }, now: Date): ParsedRow[] {
  const header = headerCells.map((h) => HEADERS[h.toLowerCase()]);
  for (const col of REQUIRED) {
    if (!header.includes(col)) throw unprocessable('FX_IMPORT_COLUMNS', 'Faltan columnas: se esperan fecha, desde, hasta y tasa');
    if (header.indexOf(col) !== header.lastIndexOf(col)) {
      throw unprocessable('FX_IMPORT_COLUMNS', 'Hay una columna repetida: deja una sola de fecha, desde, hasta y tasa');
    }
  }
  const at = Object.fromEntries(REQUIRED.map((col) => [col, header.indexOf(col)])) as Record<Column, number>;
  const headerFilled = filled(headerCells);
  // Columna sin uso justo detrás de la tasa (una nota): si trae solo cifras, puede ser
  // la otra mitad de una tasa partida por su coma decimal.
  const splitAt = csv && !decimalComma && headerCells.length > at.rate + 1 && !header[at.rate + 1] ? at.rate + 1 : -1;
  const rows: ParsedRow[] = [];
  for (const { line, cells, numeric } of body) {
    if (filled(cells) === 0) continue;
    if (rows.length >= MAX_ROWS) throw unprocessable('FX_IMPORT_TOO_LARGE', `Máximo ${MAX_ROWS} filas por importación`);
    const get = (col: Column) => cells[at[col]] ?? '';
    const date = get('date');
    const from = get('from').toUpperCase();
    const to = get('to').toUpperCase();
    const rate = decimalComma ? get('rate').replace(',', '.') : get('rate');
    const error = ((): RuleError | null => {
      // Una coma decimal en un CSV separado por comas parte la tasa en dos celdas: 300,5 se leería 300.
      // La segunda condición cubre «300,5,» cuando la cabecera tiene una columna más, como nota.
      if (filled(cells) > headerFilled || (csv && cells.length > headerCells.length && filled(cells) > REQUIRED.length) || (/^\d+$/.test(cells[splitAt] ?? '') && /^\d+$/.test(rate))) {
        return ['FX_ROW_CELLS', 'La tasa parece partida por su coma decimal, o la fila tiene más celdas que la cabecera. Escribe los decimales con punto (300.5) o separa las columnas con punto y coma para usar coma (300,5)'];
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
  // De una en una: con más de MAX_ROWS filas se corta sin haber separado el resto.
  function* body(): Generator<BodyRow> {
    for (let i = headerIdx + 1; i < lines.length; i++) yield { line: i + 1, cells: splitLine(lines[i], sep) };
  }
  return parseRateCells(splitLine(lines[headerIdx], sep), body(), { csv: true, decimalComma: sep === ';' }, now);
}

/** Celda de Excel -> texto: fechas a YYYY-MM-DD (UTC), números tal cual. */
function cellText(v: Scalar): string {
  if (v === null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? 'fecha fuera de rango' : v.toISOString().slice(0, 10);
  return cellOf(String(v));
}

export const MAX_XLSX_BYTES = 1_500_000;

/**
 * Lo único que depende del lector de core/files/xlsx: las filas de la primera hoja
 * visible, con su número y el valor de cada celda (texto, número o fecha).
 */
async function readFirstVisibleSheet(buffer: Buffer): Promise<{ line: number; values: Scalar[] }[]> {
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
  const rows: { line: number; values: Scalar[] }[] = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const values: Scalar[] = [];
    for (let c = 1; c <= Math.min(row.cellCount, 20); c++) values.push(cellValue(row.getCell(c).value));
    rows.push({ line: r, values });
  }
  return rows;
}

/** .xlsx en base64: primera hoja visible, cabecera en la primera fila no vacía. */
export async function parseRatesXlsx(base64: string, now = new Date()): Promise<ParsedRow[]> {
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo está vacío');
  if (buffer.length > MAX_XLSX_BYTES) throw unprocessable('IMPORT_TOO_LARGE', 'El archivo es demasiado grande');
  const rows: BodyRow[] = (await readFirstVisibleSheet(buffer)).map(({ line, values }) => ({
    line,
    cells: values.map(cellText),
    numeric: new Set(values.flatMap((v, i) => (typeof v === 'number' ? [i] : []))),
  }));
  const headerIdx = rows.findIndex((r) => r.cells.some((c) => c !== ''));
  if (headerIdx < 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo está vacío');
  return parseRateCells(rows[headerIdx].cells, rows.slice(headerIdx + 1), { csv: false, decimalComma: false }, now);
}

export async function parseRatesFile(format: 'csv' | 'xlsx', content: string, now = new Date()): Promise<ParsedRow[]> {
  return format === 'xlsx' ? parseRatesXlsx(content, now) : parseRatesCsv(content, now);
}
