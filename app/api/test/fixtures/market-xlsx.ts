// Archivos .xlsx inventados con la forma de los dos Excel de precios ya reunidos:
// «Precios de la competencia» (hojas Precios y Evolución, esta con fórmulas y «–») y
// «Ofertas de tóner» (hojas Resumen por modelo, Ofertas y Notas). Vendedores,
// anuncios, enlaces, teléfonos (5000 00xx) e importes no son de nadie.
import ExcelJS from 'exceljs';

async function toBuffer(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer());
}
type Cell = string | number | Date | null;
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
/** Fecha de Excel si el texto es un día real; si no, el texto. */
const isDate = (v: Cell) => (typeof v === 'string' && !Number.isNaN(day(v).getTime()) && day(v).toISOString().startsWith(v) && v !== '' ? day(v) : v);

/** Libro con las hojas y celdas dadas, tal cual. */
export async function buildSheets(sheets: Record<string, Cell[][]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name);
    rows.forEach((cells, i) => (ws.getRow(i + 1).values = cells));
  }
  return toBuffer(wb);
}

export const EVOLUTION_DATES = ['2026-11-20', '2026-11-23', '2026-11-27', '2026-11-30', '2026-12-04'];
export const WAAREE = 'Waaree BiN-08-590, 590 W bifacial';
export const LONGI = 'LONGi LR5-72HPH-550M, 550 W monofacial';
export const PRECIOS_SELLER = 'Tienda Demo Sol';
export const PRIVATE_SELLER = 'Anunciante Demo (Revolico)';
export const PRECIOS_HEADER = ['Fecha', 'Producto', 'Vendedor', 'Precio (USD)', 'Nota', 'Condición', 'Categoría', 'Informe', 'Enlace'];

export type PreciosRow = [fecha: string, producto: string, vendedor: string, precio: number | string | null, nota: string | null, condicion: string | null, categoria: string | null, informe: string | null, enlace: string | null];

/** Waaree 130 -> 125 -> 115 (y 115 repetido), LONGi y un anuncio sin precio. */
export function preciosRows(seller = PRECIOS_SELLER, prefix = ''): PreciosRow[] {
  const p = (s: string) => `${prefix}${s}`;
  const row = (fecha: string, producto: string, precio: number, enlace: string): PreciosRow => [fecha, p(producto), seller, precio, null, '1 panel', 'Paneles', 'Cierre', `https://tienda-demo-sol.example/p/${enlace}`];
  return [
    row('2026-11-20', WAAREE, 130, 'waaree-590'),
    row('2026-11-23', WAAREE, 125, 'waaree-590'),
    row('2026-11-27', WAAREE, 115, 'waaree-590'),
    row('2026-11-30', WAAREE, 115, 'waaree-590'),
    row('2026-12-04', LONGI, 126.65, 'longi-550'),
    ['2026-12-04', p('Boviet 550 W bifacial (modelo no indicado)'), PRIVATE_SELLER, null, 'Anuncio retirado', '1 panel', 'Paneles', 'Cierre', 'https://www.revolico.com/item/panel-demo-0000001'],
  ];
}

/** 149 filas de 19 productos, cada uno con su evolución: el tamaño del archivo real. */
export function preciosRows149(): PreciosRow[] {
  const start = Date.UTC(2026, 10, 1);
  return Array.from({ length: 149 }, (_, i) => {
    const product = i % 19;
    const visit = Math.floor(i / 19);
    const date = new Date(start + visit * 5 * 86_400_000).toISOString().slice(0, 10);
    return [date, `Panel Inventado PI-${500 + product * 5}, ${500 + product * 5} W`, `Tienda Demo ${product % 4}`, 100 + product + (visit % 3) * 2.5, null, '1 panel', 'Paneles', 'Cierre', `https://tienda-demo-${product % 4}.example/p/${product}`];
  });
}

/** Precios de la competencia. `evolution: false` deja solo la hoja Precios. */
export async function buildPreciosWorkbook(rows: PreciosRow[] = preciosRows(), opts: { header?: string[]; evolution?: boolean } = {}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Precios');
  ws.getRow(1).values = opts.header ?? PRECIOS_HEADER;
  rows.forEach((r, i) => (ws.getRow(2 + i).values = [isDate(r[0]), ...r.slice(1)]));
  if (opts.evolution === false) return toBuffer(wb);
  // Una fila por producto y vendedor y una columna por fecha, con fórmulas sobre
  // Precios (solo cuenta su resultado) y «–» sin dato.
  const dates = [...new Set([...EVOLUTION_DATES, ...rows.map((r) => r[0])])].filter((d) => rows.length > 20 ? rows.some((r) => r[0] === d) : EVOLUTION_DATES.includes(d)).sort();
  const evo = wb.addWorksheet('Evolución');
  evo.getRow(1).values = ['Producto', 'Vendedor', 'Primer precio', 'Último precio', 'Cambio (USD)', 'Cambio (%)', 'Fecha del último precio', ...dates.map(day)];
  const groups = new Map<string, { product: string; seller: string; byDate: Map<string, number> }>();
  for (const r of rows) {
    const key = `${r[2]}|${r[1]}`;
    const g = groups.get(key) ?? { product: r[1], seller: r[2], byDate: new Map<string, number>() };
    if (typeof r[3] === 'number') g.byDate.set(r[0], r[3]);
    groups.set(key, g);
  }
  let n = 2;
  for (const g of groups.values()) {
    const row = evo.getRow(n);
    const prices = [...g.byDate.values()];
    row.getCell(1).value = g.product;
    row.getCell(2).value = g.seller;
    row.getCell(3).value = { formula: `SUMIFS('Precios'!$D$2:$D$150,'Precios'!$B$2:$B$150,$A${n})`, result: prices[0] ?? 0 };
    row.getCell(4).value = { formula: `SUMIFS('Precios'!$D$2:$D$150,'Precios'!$B$2:$B$150,$A${n},'Precios'!$A$2:$A$150,G${n})`, result: prices.at(-1) ?? 0 };
    row.getCell(5).value = { formula: `D${n}-C${n}` } as ExcelJS.CellFormulaValue;
    // Arrastra el último precio conocido a las fechas siguientes.
    let last: number | null = null;
    dates.forEach((d, i) => {
      last = g.byDate.get(d) ?? last;
      row.getCell(8 + i).value = { formula: `IF(COUNTIFS('Precios'!$B$2:$B$150,$A${n})=0,"–",1)`, result: last ?? '–' };
    });
    n++;
  }
  return toBuffer(wb);
}

export const REVOLICO_HEADER = ['Marca', 'Modelo', 'Precio', 'Moneda', 'Precio en USD (eq.)', 'Origen del precio', 'Fecha anuncio', 'Municipio (La Habana*)', 'Teléfono vendedor', 'Anuncio'];
export type RevolicoRow = [marca: string, modelo: string, precio: number | string | null, moneda: string | null, origen: string, fecha: string, municipio: string, telefono: string | null, anuncio: string];

/**
 * USD y CUP, «Sin precio (a consultar)», un anuncio con varios modelos, el mismo
 * vendedor en dos filas y un precio fuera de ±40 % de la mediana (30 USD).
 */
export function revolicoRows(prefix = '', ad = '9000'): RevolicoRow[] {
  const m = (s: string) => `${prefix}${s}`;
  return [
    ['HP', m('85A'), 10, 'USD', 'Precio del anuncio', '2026-11-20', 'Plaza', '50000001', `${ad}0001`],
    ['HP', m('85A'), 12, 'USD', 'Precio del anuncio', '2026-11-21', 'Playa', '50000002', `${ad}0002`],
    ['HP', m('85A'), 11, 'USD', 'Precio por modelo en el texto', '2026-11-22', 'Cerro', '50000003', `${ad}0003`],
    ['HP', m('85A'), 11100, 'CUP', 'Precio del anuncio', '2026-11-22', 'Centro Habana', '50000004', `${ad}0004`],
    ['HP', m('85A'), 30, 'USD', 'Precio del anuncio', '2026-11-23', 'Playa', '50000005', `${ad}0005`],
    ['HP', m('83A'), 12, 'USD', 'Precio único del anuncio (varios modelos)', '2026-11-23', 'Plaza', '+53 5000 0001', `${ad}0001`],
    ['Brother', m('TN-1050'), null, null, 'Sin precio (a consultar)', '2026-11-24', 'Plaza', '50000006', `${ad}0006`],
  ];
}

/** Ofertas de tóner, con la tasa del archivo en el resumen. */
export async function buildRevolicoWorkbook(rows: RevolicoRow[] = revolicoRows()): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const res = wb.addWorksheet('Resumen por modelo');
  res.getCell('A1').value = 'Ofertas de tóner (demo): resumen por modelo';
  res.getCell('A3').value = 'Tasa CUP por USD usada (demo)';
  res.getCell('D3').value = 925;
  res.getRow(5).values = ['Marca', 'Modelo', 'Vendedores', 'Con precio', 'Sin precio', 'Mín USD', 'Mediana USD', 'Máx USD'];
  res.getRow(6).values = ['HP', '85A', 5, 5, 0, 10, 12, 30];
  const ws = wb.addWorksheet('Ofertas');
  ws.getRow(1).values = REVOLICO_HEADER;
  rows.forEach((r, i) => {
    const eq = typeof r[2] === 'number' ? { formula: `C${i + 2}`, result: r[3] === 'CUP' ? r[2] / 925 : r[2] } : null;
    ws.getRow(2 + i).values = [r[0], r[1], r[2], r[3], eq, r[4], isDate(r[5]), r[6], r[7], r[8]] as ExcelJS.CellValue[];
  });
  const notes = wb.addWorksheet('Notas');
  notes.getRow(1).values = ['Cómo se hizo'];
  notes.getRow(2).values = ['Fuente', 'Datos de ejemplo para pruebas.'];
  return toBuffer(wb);
}
