// Lectura segura de .xlsx: el contenido es un DATO. Antes de abrirlo con exceljs
// se lee el directorio central del zip y se rechaza una bomba zip (más de 20 MB
// descomprimidos o más de 2.000 entradas). De cada hoja solo se leen las celdas y
// de las fórmulas, el resultado guardado.
import { inflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';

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

export class ImportFileError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const EOCD_SIG = 0x06054b50;
const CDIR_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

function assertEntryMatchesDeclared(
  buf: Buffer,
  cd: number,
  declared: number,
  invalid: () => Error,
  tooLarge: () => Error,
): void {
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
  const invalid = () => new ImportFileError('IMPORT_INVALID_FILE', 'El archivo no es un Excel .xlsx válido');
  const tooLarge = () => new ImportFileError('IMPORT_TOO_LARGE', 'El archivo descomprimido es demasiado grande o tiene demasiadas partes');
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
    assertEntryMatchesDeclared(buf, p, uncompressed, invalid, tooLarge);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  if (entries !== total) throw invalid();
}

/**
 * Libro que descarta lo peligroso entre la lectura del XML y su volcado: exceljs
 * recorre celda a celda los rangos de los nombres definidos (no se usan) y usa el
 * identificador de hoja como posición de una lista. `ignoreNodes` no llega a esa parte.
 */
function safeWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const base = ExcelJS.Workbook.prototype as object;
  Object.defineProperty(wb, 'model', {
    get: () => Reflect.get(base, 'model', wb) as unknown,
    set: (model: { worksheets: { id: number }[] }) => {
      if (model.worksheets.some((ws) => ws.id > MAX_SHEET_ID)) throw new Error('Identificador de hoja fuera de rango');
      Reflect.set(base, 'model', { ...model, definedNames: [] }, wb);
    },
  });
  return wb;
}

/** Abre un .xlsx tras comprobarlo; lanza ImportFileError con código estable. */
export async function loadXlsx(buffer: Buffer): Promise<ExcelJS.Workbook> {
  assertSafeZip(buffer);
  const wb = safeWorkbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer, { ignoreNodes: IGNORED_SHEET_NODES });
  } catch {
    throw new ImportFileError('IMPORT_INVALID_FILE', 'El archivo no es un Excel .xlsx válido');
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
