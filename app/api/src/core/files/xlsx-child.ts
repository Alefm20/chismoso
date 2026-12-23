// Programa que lee un .xlsx en un proceso aparte: lo lanza xlsx.ts, que es lo que
// usa el resto de la API. El contenido es un DATO: antes de abrirlo con exceljs se
// comprueba el zip (como mucho 20 MB descomprimidos y 2.000 entradas), de cada hoja
// solo se leen las celdas y de las fórmulas, el resultado guardado.
// Recibe el archivo por la entrada estándar y escribe un JSON (WireResult).
// Node lo ejecuta también sin compilar (tests): no puede importar otros archivos del
// proyecto ni usar sintaxis de TypeScript que no se pueda borrar sin más.
import { inflateRawSync } from 'node:zlib';
import type ExcelJS from 'exceljs';

/** 5.000 filas de 20 columnas ocupan unos 5 MB; con 40 MB exceljs bloquea la API 3 s y pide 900 MB. */
export const MAX_XLSX_UNCOMPRESSED = 20 * 1024 * 1024;
export const MAX_XLSX_ENTRIES = 2000;
/** El mayor que admite Excel. */
const MAX_SHEET_ID = 65534;

/**
 * Partes de la hoja que exceljs no debe leer. Recorre celda a celda los rangos de
 * celdas combinadas y validaciones, y las columnas hasta su `max`: un archivo de
 * 1 KB con el rango A1:XFD1048576 agota la memoria y tumba la API. Lo demás no se
 * usa. Una celda combinada conserva su valor solo en la primera.
 */
const IGNORED_SHEET_NODES = [
  'sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetProtection', 'autoFilter', 'mergeCells',
  'conditionalFormatting', 'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup',
  'headerFooter', 'rowBreaks', 'drawing', 'picture', 'tableParts', 'extLst',
];

/** Motivos por los que no se admite un archivo, con el texto que ve la persona. */
export const IMPORT_ERRORS = {
  IMPORT_INVALID_FILE: 'El archivo no es un Excel .xlsx válido',
  IMPORT_TOO_LARGE: 'El archivo descomprimido es demasiado grande o tiene demasiadas partes',
} as const;
export type ReadErrorCode = keyof typeof IMPORT_ERRORS;

export class ImportFileError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
const invalid = () => new ImportFileError('IMPORT_INVALID_FILE', IMPORT_ERRORS.IMPORT_INVALID_FILE);
const tooLarge = () => new ImportFileError('IMPORT_TOO_LARGE', IMPORT_ERRORS.IMPORT_TOO_LARGE);

const EOCD_SIG = 0x06054b50;
const CDIR_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

function assertEntryMatchesDeclared(buf: Buffer, cd: number, declared: number): void {
  const method = buf.readUInt16LE(cd + 10);
  const compressed = buf.readUInt32LE(cd + 20);
  const local = buf.readUInt32LE(cd + 42);
  if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOCAL_SIG) throw invalid();
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  if (start + compressed > buf.length) throw invalid();
  if (method === 0) {
    if (compressed !== declared) throw tooLarge();
    return;
  }
  if (method !== 8) throw invalid();
  let out: Buffer;
  try {
    out = inflateRawSync(buf.subarray(start, start + compressed), { maxOutputLength: declared + 1 });
  } catch (err) {
    if (err instanceof RangeError || (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
    throw invalid();
  }
  if (out.length > declared) throw tooLarge();
}

/**
 * Comprueba el directorio central del zip sin descomprimir: número de
 * entradas y suma de tamaños descomprimidos declarados. ZIP64 no se admite
 * (un .xlsx de menos de 5 MB no lo necesita).
 */
export function assertSafeZip(buf: Buffer, limits = { maxUncompressed: MAX_XLSX_UNCOMPRESSED, maxEntries: MAX_XLSX_ENTRIES }): void {
  if (buf.length < 22) throw invalid();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw invalid();
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw tooLarge();
  if (total > limits.maxEntries) throw tooLarge();
  if (cdOffset + cdSize > eocd) throw invalid();
  let p = cdOffset;
  let entries = 0;
  let sum = 0;
  while (p < cdOffset + cdSize) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CDIR_SIG) throw invalid();
    const uncompressed = buf.readUInt32LE(p + 24);
    if (uncompressed === 0xffffffff) throw tooLarge();
    sum += uncompressed;
    entries++;
    if (entries > limits.maxEntries || sum > limits.maxUncompressed) throw tooLarge();
    // El tamaño declarado lo pone quien sube el archivo: se descomprime de
    // verdad cada entrada con tope de salida = declarado + 1, de modo que una
    // entrada que mienta se corta en cuanto lo supera (nunca más de 20 MB en total).
    assertEntryMatchesDeclared(buf, p, uncompressed);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  if (entries !== total) throw invalid();
}

/**
 * Libro que descarta lo peligroso entre la lectura del XML y su volcado: exceljs
 * recorre celda a celda los rangos de los nombres definidos (no se usan) y usa el
 * identificador de hoja como posición de una lista. `ignoreNodes` no llega a esa parte.
 */
function safeWorkbook(Workbook: typeof ExcelJS.Workbook): ExcelJS.Workbook {
  const wb = new Workbook();
  const base = Workbook.prototype as object;
  Object.defineProperty(wb, 'model', {
    get: () => Reflect.get(base, 'model', wb) as unknown,
    set: (model: { worksheets: { id: number }[] }) => {
      if (model.worksheets.some((ws) => ws.id > MAX_SHEET_ID)) throw new Error('Identificador de hoja fuera de rango');
      Reflect.set(base, 'model', { ...model, definedNames: [] }, wb);
    },
  });
  return wb;
}

async function loadWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  assertSafeZip(buffer);
  const { default: exceljs } = await import('exceljs');
  const wb = safeWorkbook(exceljs.Workbook);
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer, { ignoreNodes: IGNORED_SHEET_NODES });
  } catch {
    throw invalid();
  }
  return wb;
}

export type Scalar = string | number | boolean | Date | null;

/** Valor de una celda sin evaluar nada: fórmulas -> resultado guardado. */
export function cellValue(value: ExcelJS.CellValue | undefined): Scalar {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) return value;
  if (typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) {
      const result = (value as { result?: unknown }).result;
      if (result === undefined || result === null || typeof result === 'object') {
        return result instanceof Date ? result : null;
      }
      return result as Scalar;
    }
    if ('richText' in value && Array.isArray(value.richText)) return value.richText.map((t) => t.text).join('');
    if ('text' in value) return typeof value.text === 'string' ? value.text : null;
    return null; // { error: '#REF!' } y cualquier otro objeto.
  }
  return null;
}

/** Una celda de texto más larga llega cortada a este tamaño más un carácter. */
export const MAX_CELL_TEXT = 1000;
/** Tope de lo que se devuelve al proceso principal. */
export const MAX_OUTPUT_BYTES = 12 * 1024 * 1024;

export type ReadOptions = {
  /** Última fila que se lee de cada hoja. */
  maxRows: number;
  /** Última columna que se lee. */
  maxColumns: number;
};

// Lo que viaja en JSON. Una fecha va como { d: milisegundos } (null si no es válida)
// y un número con formato de ceros, como { n, f }.
export type WireCell = string | number | boolean | null | { d: number | null } | { n: number; f: string };
export type WireSheet = { name: string; hidden: boolean; rowCount: number; complete: boolean; rows: [row: number, cells: WireCell[]][] };
export type WireResult = { sheets: WireSheet[] } | { error: ReadErrorCode };

function wireCell(cell: ExcelJS.Cell): WireCell {
  const v = cellValue(cell.value);
  if (typeof v === 'string') return v.slice(0, MAX_CELL_TEXT + 1);
  if (v instanceof Date) return { d: Number.isNaN(v.getTime()) ? null : v.getTime() };
  if (typeof v !== 'number') return v;
  if (!Number.isFinite(v)) return String(v); // JSON lo volvería una celda vacía
  const format = cell.numFmt;
  return format && format.length <= MAX_CELL_TEXT && format.includes('00') ? { n: v, f: format } : v;
}

export async function readSheets(buffer: Buffer, { maxRows, maxColumns }: ReadOptions): Promise<WireResult> {
  const wb = await loadWorkbook(buffer);
  let budget = MAX_OUTPUT_BYTES;
  const sheets = wb.worksheets.map((ws): WireSheet => {
    const sheet: WireSheet = { name: String(ws.name).slice(0, 100), hidden: ws.state === 'hidden' || ws.state === 'veryHidden', rowCount: ws.rowCount, complete: ws.rowCount <= maxRows, rows: [] };
    ws.eachRow((row, number) => {
      if (number > maxRows || budget <= 0) return;
      const cells: WireCell[] = [];
      row.eachCell((cell, col) => {
        if (col > maxColumns) return;
        const value = wireCell(cell);
        if (value === null) return;
        while (cells.length < col - 1) cells.push(null);
        cells.push(value);
      });
      budget -= Buffer.byteLength(JSON.stringify(cells)) + 20;
      if (budget > 0) sheet.rows.push([number, cells]);
    });
    if (budget <= 0) sheet.complete = false;
    return sheet;
  });
  return { sheets };
}

/** Argumento con el que xlsx.ts lo lanza; al importar el archivo no se ejecuta nada. */
export const RUN_FLAG = '--leer-xlsx';

if (process.argv[2] === RUN_FLAG) {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  let result: WireResult;
  try {
    result = await readSheets(Buffer.concat(chunks), JSON.parse(process.argv[3]) as ReadOptions);
  } catch (err) {
    result = { error: err instanceof ImportFileError ? (err.code as ReadErrorCode) : 'IMPORT_INVALID_FILE' };
  }
  process.stdout.write(JSON.stringify(result));
}
