import { deflateRawSync } from 'node:zlib';
import { buildListadoWorkbook } from '../../../test/fixtures/catalog-xlsx.js';
import { rawRow, rawXlsx } from '../../../test/fixtures/raw-xlsx.js';
import { assertSafeZip, loadXlsx, MAX_XLSX_ENTRIES } from './xlsx.js';

/** Zip artificial: `n` entradas que DECLARAN `declared` bytes descomprimidos y contienen `content` en deflate. */
function fakeZip(n: number, declared: number, content: Buffer = Buffer.alloc(declared <= 4096 ? declared : 0)): Buffer {
  const data = deflateRawSync(content);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (let i = 0; i < n; i++) {
    const name = Buffer.from(`f${i}.xml`);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(declared, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Math.min(n, 0xffff), 8);
  eocd.writeUInt16LE(Math.min(n, 0xffff), 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

describe('protección contra bombas zip', () => {
  it('un .xlsx normal pasa la comprobación y se abre', async () => {
    const buf = await buildListadoWorkbook();
    expect(() => assertSafeZip(buf)).not.toThrow();
    await expect(loadXlsx(buf)).resolves.toBeDefined();
  });

  it('rechaza más de 20 MB descomprimidos declarados (IMPORT_TOO_LARGE) sin descomprimir', async () => {
    const bomb = fakeZip(3, 7 * 1024 * 1024);
    expect(bomb.length).toBeLessThan(1024);
    expect(() => assertSafeZip(bomb)).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
    await expect(loadXlsx(bomb)).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
  });

  it('rechaza más de 2.000 entradas', () => {
    expect(() => assertSafeZip(fakeZip(MAX_XLSX_ENTRIES + 1, 1))).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
    expect(() => assertSafeZip(fakeZip(10, 1))).not.toThrow();
  });

  it('rechaza una entrada que declara 1 KB pero se expande a 10 MB (tamaño declarado falso)', async () => {
    const liar = fakeZip(1, 1024, Buffer.alloc(10 * 1024 * 1024));
    expect(liar.length).toBeLessThan(64 * 1024);
    expect(() => assertSafeZip(liar)).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
    await expect(loadXlsx(liar)).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
  });

  it('un archivo que no es zip es IMPORT_INVALID_FILE', () => {
    expect(() => assertSafeZip(Buffer.from('no soy un zip, solo texto plano de prueba'))).toThrow(expect.objectContaining({ code: 'IMPORT_INVALID_FILE' }));
  });
});

describe('libros pequeños que piden mucho trabajo', () => {
  const ROWS = rawRow(1, 'Nombre', 'SKU') + rawRow(2, 'Panel', 'P1');
  const ALL = 'A1:XFD1048576';

  it.each([
    ['celdas combinadas', { after: `<mergeCells count="1"><mergeCell ref="${ALL}"/></mergeCells>` }],
    ['validación de datos', { after: `<dataValidations count="1"><dataValidation type="whole" sqref="${ALL}"><formula1>1</formula1></dataValidation></dataValidations>` }],
    ['columnas', { before: '<cols><col min="1" max="999999999" width="9"/></cols>' }],
    ['nombres definidos', { names: '<definedNames><definedName name="todo">Hoja!$A$1:$XFD$1048576</definedName></definedNames>' }],
  ])('no recorre un rango enorme de %s', async (_, extra) => {
    const buf = rawXlsx(ROWS, extra);
    expect(buf.length).toBeLessThan(2048);
    const wb = await loadXlsx(buf);
    expect(wb.worksheets[0].getCell('B2').value).toBe('P1');
  }, 5000);

  it('rechaza un identificador de hoja que Excel no usa: recorrerlo bloquearía la API', async () => {
    await expect(loadXlsx(rawXlsx(ROWS, { sheetId: 4294967290 }))).rejects.toMatchObject({ code: 'IMPORT_INVALID_FILE' });
    const wb = await loadXlsx(rawXlsx(ROWS, { sheetId: 65534 }));
    expect(wb.worksheets[0].getCell('B2').value).toBe('P1');
  }, 5000);
});
