// Archivos .xlsx inventados para la importación del catálogo. Reproducen dos
// formas habituales: un listado con la cabecera en la fila 6 tras un membrete
// combinado, con fórmulas y una segunda hoja sin cabecera; y un catálogo sin
// columna SKU con saltos de línea en las cabeceras. Sin costos ni precios.
import ExcelJS from 'exceljs';

async function toBuffer(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type ListadoRow = [name: string, sku: string | number | null, erp: string | number | null, stock: number | string | null];

/** Filas por defecto: incluye un SKU repetido, uno vacío y un stock negativo. */
export const LISTADO_ROWS: ListadoRow[] = [
  ['Sistema de almacenamiento Demo 112 kWh', 'DEM001', 'DEM001', 0],
  ['Panel solar Demo Solaris SX-550 550 W', 'DEM002', 'DEM002', 12],
  ['Batería modular Demo 5,43 kWh alto voltaje', 'DEM003', 'DEM003', 3],
  ['Inversor Demo 10 kW bifásico', 'DEM004', 'erp-77', 1],
  ['Cable fotovoltaico Demo #10 rojo', 'DEM005', 'DEM005', 9],
  ['Kit de transferencia Demo 220 V', 'DEM005', null, null],
  ['Canaleta Demo 16*20', 'DEM006', 2607, 28],
  ['Producto sin SKU Demo', null, null, 4],
  ['Tóner compatible Demo 17A', 'DEM007', 'DEM007', -2],
];

/** Listado con membrete, fórmulas y columnas que la importación no conoce. */
export async function buildListadoWorkbook(rows: ListadoRow[] = LISTADO_ROWS): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tienda Demo');
  ws.getCell('E1').value = 'Tienda Demo\nCalle Ficticia 123, Ciudad Demo';
  ws.mergeCells('E1:Q1');
  ws.getCell('B2').value = 'Listado de productos en WEB';
  ws.mergeCells('B2:Q3');
  ws.getCell('B4').value = '2026/01/01';
  ws.mergeCells('B4:Q5');
  ws.getRow(6).values = [null, 'Nombre', 'SKU', 'SKU ODOO', 'Disp. en almacén', 'Etiqueta', 0.25, 'Nota interna'];
  rows.forEach(([name, sku, erp, stock], i) => {
    const r = 7 + i;
    const row = ws.getRow(r);
    row.getCell(2).value = name;
    row.getCell(3).value = sku;
    row.getCell(4).value = erp;
    row.getCell(5).value = stock;
    // Con y sin resultado guardado: el importador nunca calcula la fórmula.
    row.getCell(6).value = (sku === null ? { formula: `C${r}&"-WEB"` } : { formula: `C${r}&"-WEB"`, result: `${sku}-WEB` }) as ExcelJS.CellFormulaValue;
    row.getCell(8).value = 'nota-que-no-se-importa';
  });
  const other = wb.addWorksheet('Hoja1');
  other.getRow(1).values = [null, '[DEM-0001] LAMPARA DEMO (1)'];
  other.getRow(2).values = [null, '[DEM-0002] PICADOR DEMO (1)'];
  return toBuffer(wb);
}

/** Catálogo sin columna SKU. */
export async function buildConsumiblesWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Catálogo');
  ws.getCell('B3').value = 'Catálogo de consumibles de impresión';
  ws.mergeCells('B3:E3');
  ws.getRow(5).values = [
    null,
    'Artículo y compatibilidad',
    'Próxima\ndisponibilidad',
    'Disponibilidad\ninmediata',
    'Presentación',
  ];
  ws.getRow(6).values = [null, 'Tóner negro compatible con Demo 30X (DX230) · 1 600 páginas', 2000, 75, 'Caja'];
  ws.getRow(7).values = [null, 'Tóner negro compatible con Demo 85X · 2 000 páginas', 3000, null, 'Caja'];
  ws.getRow(8).values = [null, 'Tinta negra compatible Demo EcoTank · 1 L', '-', 40, 'Botella'];
  ws.getRow(9).values = [null, { richText: [{ text: 'Tambor ' }, { text: 'Demo 32X' }] }, 600, 100, 'Caja'];
  return toBuffer(wb);
}

/** Libro sin ninguna hoja con cabecera reconocible. */
export async function buildUnrecognizedWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Datos');
  ws.getRow(1).values = [null, 'Columna A', 'Columna B'];
  ws.getRow(2).values = [null, 'x', 1];
  return toBuffer(wb);
}
