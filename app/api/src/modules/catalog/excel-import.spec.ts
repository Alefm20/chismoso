import type ExcelJS from 'exceljs';
import {
  buildConsumiblesWorkbook,
  buildListadoWorkbook,
  buildUnrecognizedWorkbook,
} from '../../../test/fixtures/catalog-xlsx.js';
import { numberFormat, rawRow, rawXlsx } from '../../../test/fixtures/raw-xlsx.js';
import { cellValue } from '../../core/files/xlsx-child.js';
import { createMatcher, ImportFileError, MAX_IMPORT_ROWS, parseProductsXlsx, parseQuantity, suggestMatch } from './excel-import.js';

describe('parser de Excel de productos', () => {
  it('formato listado: encuentra la cabecera de la fila 6 y mapea Nombre, SKU y Disp. en almacén', async () => {
    const parsed = await parseProductsXlsx(await buildListadoWorkbook());
    expect(parsed.sheet).toBe('Tienda Demo');
    expect(parsed.headerRow).toBe(6);
    expect(parsed.columns).toEqual({ name: 'Nombre', sku: 'SKU', stock: 'Disp. en almacén' });
    expect(parsed.rows[1]).toEqual({
      row: 8,
      sku: 'DEM002',
      name: 'Panel solar Demo Solaris SX-550 550 W',
      stockOnHand: '12.0000',
      skuGenerated: false,
      errors: [],
    });
  });

  it('criterio 4: errores por fila (SKU repetido, SKU vacío, stock negativo) sin romper el resto', async () => {
    const parsed = await parseProductsXlsx(await buildListadoWorkbook());
    const bySku = (row: number) => parsed.rows.find((r) => r.row === row)!;
    expect(parsed.rows).toHaveLength(9);
    expect(bySku(11).errors).toEqual([]); // primera aparición de DEM005
    expect(bySku(12).errors).toEqual(['SKU repetido en el archivo (fila 11)']);
    expect(bySku(12).stockOnHand).toBe('0.0000'); // stock vacío = 0
    expect(bySku(14).errors).toEqual(['Falta el SKU']);
    expect(bySku(15).errors).toEqual(['El stock no puede ser negativo']);
    expect(parsed.rows.filter((r) => r.errors.length === 0)).toHaveLength(6);
  });

  it('formato «consumibles»: sin columna SKU genera el SKU desde el nombre y lee texto enriquecido', async () => {
    const parsed = await parseProductsXlsx(await buildConsumiblesWorkbook());
    expect(parsed.headerRow).toBe(5);
    expect(parsed.columns).toEqual({ name: 'Artículo y compatibilidad', stock: 'Disponibilidad\ninmediata' });
    expect(parsed.rows.map((r) => [r.sku, r.stockOnHand, r.skuGenerated])).toEqual([
      ['TONER-NEGRO-COMPATIBLE-CON-DEMO-30X-DX23', '75.0000', true],
      ['TONER-NEGRO-COMPATIBLE-CON-DEMO-85X-2-00', '0.0000', true],
      ['TINTA-NEGRA-COMPATIBLE-DEMO-ECOTANK-1-L', '40.0000', true],
      ['TAMBOR-DEMO-32X', '100.0000', true],
    ]);
    expect(parsed.rows[3].name).toBe('Tambor Demo 32X');
  });

  it('sin cabecera reconocible o con un archivo que no es xlsx: error de archivo con código', async () => {
    await expect(parseProductsXlsx(await buildUnrecognizedWorkbook())).rejects.toMatchObject({ code: 'IMPORT_NO_HEADER' });
    await expect(parseProductsXlsx(Buffer.from('no soy un excel'))).rejects.toBeInstanceOf(ImportFileError);
  });

  it('las fórmulas no se evalúan: solo se lee el resultado guardado (o nada)', () => {
    expect(cellValue({ formula: 'E7/0.8', result: 12.5 } as ExcelJS.CellValue)).toBe(12.5);
    expect(cellValue({ sharedFormula: 'F7', result: 3 } as unknown as ExcelJS.CellValue)).toBe(3);
    expect(cellValue({ formula: 'HYPERLINK("http://x")' } as ExcelJS.CellValue)).toBeNull();
    expect(cellValue({ error: '#REF!' } as ExcelJS.CellValue)).toBeNull();
    expect(cellValue({ text: 'enlace', hyperlink: 'http://x' } as ExcelJS.CellValue)).toBe('enlace');
  });

  it('más filas de las permitidas: se rechaza entero, también con una fila suelta al final de la hoja', async () => {
    const head = rawRow(1, 'Nombre', 'SKU');
    const full = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => rawRow(i + 2, `Producto ${i}`, `S${i}`)).join('');
    expect((await parseProductsXlsx(rawXlsx(head + full))).rows).toHaveLength(MAX_IMPORT_ROWS);
    const extra = rawRow(MAX_IMPORT_ROWS + 2, 'Una más', 'SX');
    await expect(parseProductsXlsx(rawXlsx(head + full + extra))).rejects.toMatchObject({ code: 'IMPORT_TOO_MANY_ROWS' });
    await expect(parseProductsXlsx(rawXlsx(head + rawRow(1048576, 'Lejos', 'S1')))).rejects.toMatchObject({ code: 'IMPORT_TOO_MANY_ROWS' });
  });

  it('caracteres de control en SKU o nombre: error de esa fila (la base no los admite)', async () => {
    // Excel los escribe como _x0000_ en la tabla de textos y exceljs los decodifica.
    const cells = (r: number, name: number, sku: number) => `<row r="${r}"><c r="A${r}" t="s"><v>${name}</v></c><c r="B${r}" t="s"><v>${sku}</v></c></row>`;
    const shared = ['Nombre', 'SKU', 'Panel', 'A_x0000_1', 'Pa_x0000_nel', 'A2', 'A3'];
    const parsed = await parseProductsXlsx(rawXlsx(cells(1, 0, 1) + cells(2, 2, 3) + cells(3, 4, 5) + cells(4, 2, 6), { shared }));
    expect(parsed.rows.map((r) => r.errors)).toEqual([['El SKU tiene caracteres no válidos'], ['El nombre tiene caracteres no válidos'], []]);
  });

  it('nombre y SKU demasiado largos: error de esa fila, que no guarda el texto que sobra', async () => {
    const long = (r: number, name: string, sku: string) => rawRow(r, name, sku);
    const rows = [
      long(2, 'n'.repeat(301), 'A1'),
      long(3, 'Panel', 's'.repeat(65)),
      long(4, 'n'.repeat(30_000), 's'.repeat(30_000)),
      // Cortado sin más, sería un nombre válido.
      long(5, `Panel${' '.repeat(2000)}otro`, 'A2'),
      long(6, 'n'.repeat(300), 's'.repeat(64)),
      long(7, 'Panel', 's'.repeat(66)),
    ];
    const parsed = await parseProductsXlsx(rawXlsx(rawRow(1, 'Nombre', 'SKU') + rows.join('')));
    const NAME = 'El nombre supera 300 caracteres';
    const SKU = 'El SKU supera 64 caracteres';
    expect(parsed.rows.map((r) => r.errors)).toEqual([[NAME], [SKU], [NAME, SKU], [NAME], [], [SKU]]);
    for (const r of parsed.rows) expect([r.name.length <= 301, r.sku.length <= 65]).toEqual([true, true]);
  });

  it('un texto muy largo no es una cabecera, y una fecha imposible es un error de su fila', async () => {
    const date = '<row r="2"><c r="A2" s="1"><v>1e300</v></c><c r="B2" t="str"><v>A1</v></c></row>';
    const parsed = await parseProductsXlsx(rawXlsx(rawRow(1, 'Nombre', 'SKU') + date + rawRow(3, 'Panel', 'A2'), { styles: numberFormat('yyyy-mm-dd') }));
    expect(parsed.rows.map((r) => r.errors)).toEqual([['El nombre es una fecha que no existe'], []]);
    await expect(parseProductsXlsx(rawXlsx(rawRow(1, `Nombre${' '.repeat(200)}`, 'SKU')))).rejects.toMatchObject({ code: 'IMPORT_NO_HEADER' });
  });

  it('un SKU que solo cambia en mayúsculas es el mismo SKU', async () => {
    const parsed = await parseProductsXlsx(rawXlsx(rawRow(1, 'Nombre', 'SKU') + rawRow(2, 'Panel', 'abc-1') + rawRow(3, 'Panel', 'ABC-1')));
    expect(parsed.rows[1].errors).toEqual(['SKU repetido en el archivo (fila 2)']);
  });

  it('cantidades como Decimal(18,4) en string, sin float', () => {
    expect(parseQuantity(2.6666666666666665)).toEqual({ ok: true, value: '2.6667' });
    expect(parseQuantity('1,300.50')).toEqual({ ok: true, value: '1300.5000' });
    expect(parseQuantity('2,5')).toEqual({ ok: true, value: '2.5000' });
    expect(parseQuantity('-')).toEqual({ ok: true, value: '0.0000' });
    expect(parseQuantity(null)).toEqual({ ok: true, value: '0.0000' });
    expect(parseQuantity('muchos')).toEqual({ ok: false, error: 'El stock no es un número' });
    expect(parseQuantity(1e15)).toEqual({ ok: false, error: 'El stock es demasiado grande' });
  });
});

describe('emparejamiento sugerido con el maestro', () => {
  const masters = [
    { id: 'm1', brand: 'Solaris', model: 'SX-550', aliases: ['Panel Solaris 550'] },
    { id: 'm2', brand: 'Demo', model: '30X', aliases: ['DX230'] },
    { id: 'm3', brand: 'Otra', model: 'X1', aliases: [] },
  ];

  it('por marca+modelo dentro del nombre', () => {
    expect(suggestMatch('Panel solar Demo Solaris SX-550 550 W', masters)).toEqual({ masterProductId: 'm1', brand: 'Solaris', model: 'SX-550', by: 'marca+modelo' });
  });

  it('por alias cuando no aparecen marca y modelo juntos', () => {
    expect(suggestMatch('Tóner compatible (DX230)', masters)).toEqual({ masterProductId: 'm2', brand: 'Demo', model: '30X', by: 'alias' });
  });

  it('sin coincidencia de palabra completa no sugiere nada', () => {
    expect(suggestMatch('Producto OtraX1 sin relación', masters)).toBeNull();
  });

  it('5.000 nombres contra 5.000 maestros en menos de 2 segundos', () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ id: `m${i}`, brand: 'Solaris', model: `SX ${i}`, aliases: [`Panel ${i} W`] }));
    const match = createMatcher(many);
    const start = performance.now();
    for (let i = 0; i < 5000; i++) expect(match(`Panel Solaris SX-${i} nuevo`)?.masterProductId).toBe(`m${i}`);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
