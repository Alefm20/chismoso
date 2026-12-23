import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { Logger } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { buildListadoWorkbook } from '../../../test/fixtures/catalog-xlsx.js';
import { numberFormat, rawFiles, rawRow, rawXlsx, zip64Trick, zipShifted } from '../../../test/fixtures/raw-xlsx.js';
import { assertSafeZip, cellValue, MAX_CELL_TEXT, MAX_XLSX_ENTRIES } from './xlsx-child.js';
import { readXlsx, XlsxReader } from './xlsx.js';

const ALL_CELLS = { maxRows: 100, maxColumns: 20 };
const read = (buf: Buffer) => readXlsx(buf, ALL_CELLS);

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
    await expect(read(buf)).resolves.toBeDefined();
  });

  it('rechaza más de 20 MB descomprimidos declarados (IMPORT_TOO_LARGE) sin descomprimir', async () => {
    const bomb = fakeZip(3, 7 * 1024 * 1024);
    expect(bomb.length).toBeLessThan(1024);
    expect(() => assertSafeZip(bomb)).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
    await expect(read(bomb)).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
  });

  it('rechaza más de 2.000 entradas', () => {
    expect(() => assertSafeZip(fakeZip(MAX_XLSX_ENTRIES + 1, 1))).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
    expect(() => assertSafeZip(fakeZip(10, 1))).not.toThrow();
  });

  it('rechaza una entrada que declara 1 KB pero se expande a 10 MB (tamaño declarado falso)', async () => {
    const liar = fakeZip(1, 1024, Buffer.alloc(10 * 1024 * 1024));
    expect(liar.length).toBeLessThan(64 * 1024);
    expect(() => assertSafeZip(liar)).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
    await expect(read(liar)).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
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
    const sheets = await read(buf);
    expect(sheets[0].rows[1].cells[1]).toBe('P1');
  }, 5000);

  it('rechaza un identificador de hoja que Excel no usa: recorrerlo bloquearía la API', async () => {
    await expect(read(rawXlsx(ROWS, { sheetId: 4294967290 }))).rejects.toMatchObject({ code: 'IMPORT_INVALID_FILE' });
    const sheets = await read(rawXlsx(ROWS, { sheetId: 65534 }));
    expect(sheets[0].rows[1].cells[1]).toBe('P1');
  }, 5000);
});

describe('zip con un directorio que no es el que se ve', () => {
  const plain = rawFiles(rawRow(1, 'inocuo'));
  const hidden = rawFiles(rawRow(1, 'oculto'), { after: ' '.repeat(21 * 1024 * 1024) });

  it.each([
    ['número de disco', 4, 2],
    ['disco del directorio', 6, 2],
    ['entradas de este disco', 8, 2],
    ['entradas', 10, 2],
    ['tamaño del directorio', 12, 4],
    ['posición del directorio', 16, 4],
  ] as const)('rechaza el campo «%s» al máximo: JSZip leería otro directorio en ZIP64', (_, at, bytes) => {
    const buf = zip64Trick(plain, hidden, { at, bytes });
    expect(buf.length).toBeLessThan(64 * 1024);
    expect(() => assertSafeZip(buf)).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
  });

  it('rechaza las firmas ZIP64 aunque ningún campo esté al máximo', () => {
    const buf = zip64Trick(plain, hidden, { at: 4, bytes: 2 });
    buf.writeUInt16LE(0, buf.length - 18);
    expect(() => assertSafeZip(buf)).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
  });

  it('rechaza bytes entre el directorio y el final: JSZip desplazaría las posiciones y leería otras entradas', () => {
    expect(() => assertSafeZip(zipShifted(plain, hidden))).toThrow(expect.objectContaining({ code: 'IMPORT_INVALID_FILE' }));
  });
});

describe('partes pequeñas en el archivo y enormes en memoria', () => {
  const CELL = '<row r="1"><c r="A1" s="1"><v>1</v></c></row>';

  it('un formato numérico de más de 255 caracteres, el máximo de Excel, se rechaza sin interpretarlo', async () => {
    const start = performance.now();
    for (const code of ['['.repeat(256), '['.repeat(1_000_000), '&quot;'.repeat(256)]) {
      await expect(read(rawXlsx(CELL, { styles: numberFormat(code) }))).rejects.toMatchObject({ code: 'IMPORT_INVALID_FILE' });
    }
    expect(performance.now() - start).toBeLessThan(8000);
  }, 40_000);

  it('un formato de 255 caracteres vale, y las fechas siguen siendo fechas', async () => {
    const long = `yyyy-mm-dd${'&quot;x&quot;'.repeat(81)}  `;
    const [sheet] = await read(rawXlsx(CELL, { styles: numberFormat(long) }));
    expect(sheet.rows[0].cells[0]).toBeInstanceOf(Date);
  });

  it.each([
    ['filas', rawXlsx('<row/>'.repeat(3_000_000))],
    ['formatos de celda', rawXlsx(CELL, { styles: `<cellXfs>${'<xf/>'.repeat(3_000_000)}</cellXfs>` })],
  ])('millones de %s vacías se rechazan antes de crearlas', (_, buf) => {
    expect(buf.length).toBeLessThan(64 * 1024);
    expect(() => assertSafeZip(buf)).toThrow(expect.objectContaining({ code: 'IMPORT_TOO_LARGE' }));
  });

  it('un texto enorme repetido en miles de celdas llega cortado', async () => {
    const shared = ['a b '.repeat(250_000)];
    const cells = Array.from({ length: 3000 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>0</v></c></row>`).join('');
    const [sheet] = await readXlsx(rawXlsx(cells, { shared }), { maxRows: 3000, maxColumns: 5 });
    expect(new Set(sheet.rows.map((r) => (r.cells[0] as string).length))).toEqual(new Set([MAX_CELL_TEXT + 1]));
  }, 20_000);

  it('el texto enriquecido se corta mientras se une, no después', () => {
    let read = 0;
    const part = { get text() { read++; return 'x'.repeat(500); } };
    expect(cellValue({ richText: Array(1000).fill(part) })).toHaveLength(MAX_CELL_TEXT + 1);
    expect(read).toBeLessThan(5);
  });
});

describe('lectura en un proceso aparte', () => {
  const BOOK = rawXlsx(rawRow(1, 'Nombre', 'SKU') + rawRow(2, 'Panel', 'P1'));
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'xlsx-spec-'));
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  /** Lector que, en lugar del de verdad, lanza este programa. */
  const fake = (code: string, limits: ConstructorParameters<typeof XlsxReader>[0] = {}) => {
    const script = join(dir, `${Math.random()}.mjs`);
    writeFileSync(script, code);
    return new XlsxReader({ ...limits, script });
  };
  const alive = (mark: string) => {
    const out = execFileSync('ps', ['-axo', 'args'], { encoding: 'utf8' });
    return out.split('\n').filter((line) => line.includes(mark));
  };
  const answer = (sheets: unknown) => `process.stdout.write(${JSON.stringify(JSON.stringify({ sheets }))})`;

  it('conserva fechas, números, textos, ceros a la izquierda, número de fila y hoja oculta', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tasas');
    ws.getRow(3).values = [new Date(Date.UTC(2026, 11, 1)), '1.234', 1.234, true, null, { formula: 'A1', result: 7 }];
    ws.getCell('B5').value = 123;
    ws.getCell('B5').numFmt = '00000';
    wb.addWorksheet('Oculta', { state: 'hidden' });
    const [first, second] = await read(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(first).toEqual({
      name: 'Tasas', hidden: false, rowCount: 5, complete: true,
      rows: [
        { row: 3, cells: [new Date(Date.UTC(2026, 11, 1)), '1.234', 1.234, true, null, 7], formats: new Map() },
        { row: 5, cells: [null, 123], formats: new Map([[1, '00000']]) },
      ],
    });
    expect(second).toMatchObject({ name: 'Oculta', hidden: true, rows: [] });
  });

  it('una fecha o un número imposibles no se confunden con una celda vacía', async () => {
    const cells = '<row r="1"><c r="A1" s="1"><v>1e300</v></c><c r="B1"><v>1e999</v></c></row>';
    const [sheet] = await read(rawXlsx(cells, { styles: numberFormat('yyyy-mm-dd') }));
    expect(sheet.rows[0].cells).toEqual([new Date(NaN), 'Infinity']);
  });

  it('pasado el tope de filas o de columnas lo dice y no devuelve lo que sobra', async () => {
    const [sheet] = await readXlsx(rawXlsx([1, 2, 3].map((r) => rawRow(r, 'a', 'b', 'c')).join('')), { maxRows: 2, maxColumns: 2 });
    expect(sheet).toMatchObject({ rowCount: 3, complete: false });
    expect(sheet.rows.map((r) => r.cells)).toEqual([['a', 'b'], ['a', 'b']]);
  });

  it('si agota la memoria, falla esa lectura y nada más', async () => {
    const big = rawXlsx(Array.from({ length: 60_000 }, (_, i) => rawRow(i + 1, `Producto ${i}`, `S${i}`)).join(''));
    await expect(new XlsxReader({ heapMb: 24 }).read(big, ALL_CELLS)).rejects.toMatchObject({ code: 'IMPORT_UNREADABLE' });
    await expect(read(BOOK)).resolves.toHaveLength(1);
  }, 20_000);

  it('si se bloquea, se cierra a la fuerza al acabar el tiempo y no queda vivo', async () => {
    const reader = fake("process.on('SIGTERM', () => {}); for (;;);", { timeoutMs: 700 });
    const start = performance.now();
    await expect(reader.read(BOOK, ALL_CELLS)).rejects.toMatchObject({ code: 'IMPORT_UNREADABLE' });
    expect(performance.now() - start).toBeLessThan(5000);
    expect(alive(dir)).toEqual([]);
  }, 10_000);

  it.each([
    ['nada', ''],
    ['algo que no es JSON', 'process.stdout.write("hola")'],
    ['un código de salida', 'process.exit(3)'],
    ['un error desconocido', 'process.stdout.write(JSON.stringify({ error: "toString" }))'],
    ['hojas sin filas', answer([{ name: 'x', hidden: false, rowCount: 1, complete: true }])],
    ['una celda con un objeto', answer([{ name: 'x', hidden: false, rowCount: 1, complete: true, rows: [[1, [{ otro: 1 }]]] }])],
    ['más columnas de las pedidas', answer([{ name: 'x', hidden: false, rowCount: 1, complete: true, rows: [[1, Array(21).fill('a')]] }])],
    ['más bytes del tope', 'const b = "x".repeat(1e6); for (let i = 0; i < 40; i++) process.stdout.write(b)'],
  ])('si devuelve %s, es un error claro', async (_, code) => {
    await expect(fake(code).read(BOOK, ALL_CELLS)).rejects.toMatchObject({ code: 'IMPORT_UNREADABLE', message: expect.stringContaining('No se pudo leer el Excel') });
  }, 20_000);

  it('no recibe ninguna variable de la API', async () => {
    vi.stubEnv('SECRETO_DE_PRUEBA', 'no-debe-salir');
    const names = fake('process.stdout.write(JSON.stringify({ sheets: [{ name: Object.keys(process.env).join(), hidden: false, rowCount: 0, complete: true, rows: [] }] }))');
    const [{ name }] = await names.read(BOOK, ALL_CELLS);
    vi.unstubAllEnvs();
    // Las que pone el propio shell o macOS.
    expect(name.split(',').filter((n) => !['PWD', 'SHLVL', '_', 'OLDPWD', '__CF_USER_TEXT_ENCODING', ''].includes(n))).toEqual([]);
  });

  it('lee por turnos: espera la segunda y rechaza la que no cabe en la cola', async () => {
    const reader = new XlsxReader({ parallel: 1, queue: 1 });
    const results = await Promise.allSettled([1, 2, 3].map(() => reader.read(BOOK, ALL_CELLS)));
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected']);
    expect(results[2]).toMatchObject({ reason: { code: 'IMPORT_BUSY' } });
    // Un fallo también devuelve el turno.
    const broken = fake('process.exit(1)', { parallel: 1, queue: 0 });
    for (let i = 0; i < 3; i++) await expect(broken.read(BOOK, ALL_CELLS)).rejects.toMatchObject({ code: 'IMPORT_UNREADABLE' });
  }, 20_000);
});
