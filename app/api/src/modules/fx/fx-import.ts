// Lectura de la importación de tasas: CSV (fecha,desde,hasta,tasa) o .xlsx en
// base64 (exceljs con la protección contra bombas zip de core/files/xlsx; primera
// hoja, cabecera en la primera fila no vacía). El archivo es un dato: de una
// fórmula solo se toma el resultado guardado.
import { unprocessable } from '../../core/errors/app-error.js';
import { cellValue, ImportFileError, loadXlsx, type Scalar } from '../../core/files/xlsx.js';
import { isDay } from './exchange-rate.service.js';
import type { ImportRow } from './fx.schemas.js';

export const MAX_ROWS = 5000;

// En un CSV con punto y coma, «1,234» puede ser 1,234 o 1.234 (miles).
const AMBIGUOUS_RATE = /^[1-9]\d{0,2}[.,]\d{3}$/;

export type ParsedRow = Omit<ImportRow, 'status'> & { ok: boolean };

const HEADERS: Record<string, 'date' | 'from' | 'to' | 'rate'> = {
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

/** Valida las filas ya separadas en celdas (texto); `lineOf` da el número de línea. */
function parseRateCells(headerCells: string[], body: { line: number; cells: string[] }[], decimalComma: boolean): ParsedRow[] {
  const header = headerCells.map((h) => HEADERS[h.trim().toLowerCase()]);
  for (const col of ['date', 'from', 'to', 'rate'] as const) {
    if (!header.includes(col)) throw unprocessable('FX_IMPORT_COLUMNS', 'Faltan columnas: se esperan fecha, desde, hasta y tasa');
  }
  const rows: ParsedRow[] = [];
  for (const { line, cells } of body) {
    if (cells.every((c) => c.trim() === '')) continue;
    if (rows.length >= MAX_ROWS) throw unprocessable('FX_IMPORT_TOO_LARGE', `Máximo ${MAX_ROWS} filas por importación`);
    const get = (col: 'date' | 'from' | 'to' | 'rate') => (cells[header.indexOf(col)] ?? '').trim();
    const date = get('date');
    const from = get('from').toUpperCase();
    const to = get('to').toUpperCase();
    const rate = decimalComma ? get('rate').replace(',', '.') : get('rate');
    let error: string | null = null;
    if (!isDay(date)) error = 'Fecha no válida (YYYY-MM-DD)';
    else if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) error = 'Moneda no válida (código ISO de 3 letras)';
    else if (from === to) error = 'Las monedas deben ser distintas';
    else if (decimalComma && AMBIGUOUS_RATE.test(get('rate'))) error = 'Tasa ambigua: escribe 1234 o 1,2340 para distinguir miles de decimales';
    else if (!/^\d{1,14}(\.\d{1,4})?$/.test(rate) || !/[1-9]/.test(rate)) error = 'Tasa no válida (> 0, hasta 4 decimales)';
    rows.push({ line, date: date || null, from: from || null, to: to || null, rate: rate || null, error, ok: error === null });
  }
  if (rows.length === 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo no tiene filas');
  return rows;
}

/** Acepta coma o punto y coma como separador; la tasa con punto o coma decimal. */
export function parseRatesCsv(text: string): ParsedRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => l.trim() !== '');
  if (headerIdx < 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo está vacío');
  const sep = lines[headerIdx].includes(';') ? ';' : ',';
  const body = lines.slice(headerIdx + 1).map((l, i) => ({ line: headerIdx + i + 2, cells: l.trim() === '' ? [] : splitLine(l, sep) }));
  return parseRateCells(splitLine(lines[headerIdx], sep), body, sep === ';');
}

/** Celda de Excel -> texto: fechas a YYYY-MM-DD (UTC), números tal cual. */
function cellText(v: Scalar): string {
  if (v === null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? 'fecha fuera de rango' : v.toISOString().slice(0, 10);
  return String(v).trim();
}

export const MAX_XLSX_BYTES = 1_500_000;

/** .xlsx en base64: primera hoja, cabecera en la primera fila no vacía. */
export async function parseRatesXlsx(base64: string): Promise<ParsedRow[]> {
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
  const ws = wb.worksheets[0];
  if (!ws) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo no tiene hojas');
  if (ws.rowCount > MAX_ROWS + 50) throw unprocessable('FX_IMPORT_TOO_LARGE', `Máximo ${MAX_ROWS} filas por importación`);
  const rows: { line: number; cells: string[] }[] = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= Math.min(row.cellCount, 20); c++) cells.push(cellText(cellValue(row.getCell(c).value)));
    rows.push({ line: r, cells });
  }
  const headerIdx = rows.findIndex((r) => r.cells.some((c) => c !== ''));
  if (headerIdx < 0) throw unprocessable('FX_IMPORT_EMPTY', 'El archivo está vacío');
  return parseRateCells(rows[headerIdx].cells, rows.slice(headerIdx + 1), false);
}

export async function parseRatesFile(format: 'csv' | 'xlsx', content: string): Promise<ParsedRow[]> {
  return format === 'xlsx' ? parseRatesXlsx(content) : parseRatesCsv(content);
}
