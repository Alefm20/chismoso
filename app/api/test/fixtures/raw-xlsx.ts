// Libros .xlsx escritos a mano: lo que exceljs no dejaría crear (rangos enormes,
// caracteres de control, directorios zip engañosos) y un archivo hostil sí puede traer.
import { deflateRawSync } from 'node:zlib';

type ZipFiles = Record<string, string | Buffer>;

/** Entradas locales seguidas y su directorio central; `base` es la posición de la primera. */
function zipParts(files: ZipFiles, base = 0) {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = base;
  for (const [path, content] of Object.entries(files)) {
    const name = Buffer.from(path);
    const raw = Buffer.from(content);
    const data = deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  return { count: Object.keys(files).length, locals: Buffer.concat(locals), directory: Buffer.concat(centrals) };
}

function zipEnd(count: number, size: number, offset: number): Buffer {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return end;
}

export function zipFiles(files: ZipFiles): Buffer {
  const z = zipParts(files);
  return Buffer.concat([z.locals, z.directory, zipEnd(z.count, z.directory.length, z.locals.length)]);
}

/** Zip con un directorio visible inocuo y otro ZIP64 oculto, que es el que lee JSZip si algún campo del final está al máximo. */
export function zip64Trick(visible: ZipFiles, hidden: ZipFiles, field: { at: number; bytes: 2 | 4 }): Buffer {
  const v = zipParts(visible);
  const h = zipParts(hidden, v.locals.length);
  const visibleAt = v.locals.length + h.locals.length;
  const hiddenAt = visibleAt + v.directory.length;
  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50, 0);
  record.writeBigUInt64LE(44n, 4);
  record.writeBigUInt64LE(BigInt(h.count), 24);
  record.writeBigUInt64LE(BigInt(h.count), 32);
  record.writeBigUInt64LE(BigInt(h.directory.length), 40);
  record.writeBigUInt64LE(BigInt(hiddenAt), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(hiddenAt + h.directory.length), 8);
  locator.writeUInt32LE(1, 16);
  const end = zipEnd(v.count, v.directory.length, visibleAt);
  end.fill(0xff, field.at, field.at + field.bytes);
  return Buffer.concat([v.locals, h.locals, v.directory, h.directory, record, locator, end]);
}

/**
 * Zip con bytes sin declarar entre el directorio y el final: JSZip los toma por un
 * prefijo, desplaza todas las posiciones y lee `hidden` en lugar de `visible`. Los
 * dos deben tener los mismos nombres, para que sus directorios midan igual.
 */
export function zipShifted(visible: ZipFiles, hidden: ZipFiles): Buffer {
  const v = zipParts(visible);
  const shift = v.directory.length;
  const h = zipParts(hidden, v.locals.length - shift);
  return Buffer.concat([v.locals, h.locals, v.directory, h.directory, zipEnd(v.count, v.directory.length, v.locals.length + h.locals.length)]);
}

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** Libro mínimo de una hoja: `rows` va dentro de <sheetData>; `before` y `after`, a su lado; `shared`, la tabla de textos; `names`, los nombres definidos del libro; `styles`, el contenido de los estilos. */
type RawOptions = { before?: string; after?: string; shared?: string[]; names?: string; sheetId?: number; styles?: string };
export const rawXlsx = (rows: string, options: RawOptions = {}): Buffer => zipFiles(rawFiles(rows, options));

export function rawFiles(rows: string, { before = '', after = '', shared = [], names = '', sheetId = 1, styles = '' }: RawOptions = {}): Record<string, string> {
  return {
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="Hoja" sheetId="${sheetId}" r:id="rId1"/></sheets>${names}</workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<sst xmlns="${MAIN}">${shared.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}">${before}<sheetData>${rows}</sheetData>${after}</worksheet>`,
    ...(styles ? { 'xl/styles.xml': `<styleSheet xmlns="${MAIN}">${styles}</styleSheet>` } : {}),
  };
}

/** Estilos con un formato numérico propio, que usan las celdas con s="1". */
export const numberFormat = (code: string) =>
  `<numFmts count="1"><numFmt numFmtId="200" formatCode="${code}"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="200" applyNumberFormat="1"/></cellXfs>`;

/** Fila con celdas de texto en A, B, C… */
export const rawRow = (r: number, ...cells: string[]) =>
  `<row r="${r}">${cells.map((v, i) => `<c r="${String.fromCharCode(65 + i)}${r}" t="str"><v>${v}</v></c>`).join('')}</row>`;
