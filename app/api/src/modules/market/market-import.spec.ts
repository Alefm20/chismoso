import {
  buildPreciosWorkbook, buildRevolicoWorkbook, buildSheets, LONGI, PRECIOS_HEADER, preciosRows, preciosRows149, PRECIOS_SELLER, revolicoRows, WAAREE,
  type PreciosRow, type RevolicoRow,
} from '../../../test/fixtures/market-xlsx.js';
import { parseAmount, parseDay, parseMarketXlsx, type ParsedMarketFile } from './market-import.js';

const NOW = new Date('2026-12-23T15:00:00Z');
const parse = (buffer: Buffer, currency?: string) => parseMarketXlsx(buffer, { currency, now: NOW });
const offer = (f: ParsedMarketFile, title: string) => f.offers.find((o) => o.title === title)!;
const prices = (f: ParsedMarketFile, title: string) => offer(f, title).observations.map((o) => `${o.date} ${o.amount} ${o.currency}`);
const errorsOf = (f: ParsedMarketFile) => f.rows.filter((r) => r.errors.length > 0).map((r) => `${r.sheet} ${r.row}: ${r.errors.join('; ')}`);
const precio = (fecha: string, precioValue: number | string | null, extra: Partial<{ producto: string; vendedor: string; nota: string; condicion: string; enlace: string }> = {}): PreciosRow =>
  [fecha, extra.producto ?? 'Panel Demo PD-550', extra.vendedor ?? PRECIOS_SELLER, precioValue, extra.nota ?? null, extra.condicion ?? '1 panel', 'Paneles', 'Cierre', extra.enlace ?? null];
const only = (rows: PreciosRow[], header?: string[]) => buildPreciosWorkbook(rows, { evolution: false, header });

describe('Excel de precios de la competencia', () => {
  it('une Precios y Evolución: cada precio con su fecha, sin contar como visto lo que la evolución arrastra', async () => {
    const f = await parse(await buildPreciosWorkbook());
    expect(f).toMatchObject({ format: 'PRECIOS', sheets: ['Precios', 'Evolución'], needsCurrency: false });
    expect(errorsOf(f)).toEqual([]);
    expect(prices(f, WAAREE)).toEqual(['2026-11-20 130.0000 USD', '2026-11-23 125.0000 USD', '2026-11-27 115.0000 USD', '2026-11-30 115.0000 USD']);
    expect(prices(f, LONGI)).toEqual(['2026-12-04 126.6500 USD']);
    expect(offer(f, WAAREE)).toMatchObject({ seller: PRECIOS_SELLER, privateSeller: false, url: 'https://tienda-demo-sol.example/p/waaree-590', category: 'Paneles', condition: '1 panel' });
    const none = f.offers.find((o) => o.title.startsWith('Boviet'))!;
    expect(none).toMatchObject({ observations: [], days: ['2026-12-04'], note: 'Anuncio retirado', privateSeller: true });
  });

  it('149 filas y 19 evoluciones: todas entran, cada una con su fila', async () => {
    const f = await parse(await buildPreciosWorkbook(preciosRows149()));
    expect(errorsOf(f)).toEqual([]);
    expect(f.rows.filter((r) => r.sheet === 'Precios')).toHaveLength(149);
    expect(f.rows.filter((r) => r.sheet === 'Evolución')).toHaveLength(19);
    expect(f.offers).toHaveLength(19);
    expect(f.offers.reduce((n, o) => n + o.observations.length, 0)).toBe(149);
  });

  it('un precio que solo está en la evolución entra con su fecha; si contradice a Precios, es un error de esa fila', async () => {
    const evo = (cells: (number | string | null)[]) => ({
      Precios: [PRECIOS_HEADER, [new Date('2026-11-20T00:00:00Z'), 'Panel A', 'Tienda Demo', 100]],
      Evolución: [['Producto', 'Vendedor', new Date('2026-11-20T00:00:00Z'), '2026-11-25', new Date('2026-12-01T00:00:00Z')], ['Panel A', 'Tienda Demo', ...cells]],
    });
    const ok = await parse(await buildSheets(evo([100, 90, 90])));
    expect(errorsOf(ok)).toEqual([]);
    expect(prices(ok, 'Panel A')).toEqual(['2026-11-20 100.0000 USD', '2026-11-25 90.0000 USD']);
    const bad = await parse(await buildSheets(evo([101, 90, '–'])));
    expect(errorsOf(bad)).toEqual([expect.stringMatching(/^Evolución 2: .*2026-11-20.*fila 2/)]);
    expect(prices(bad, 'Panel A')).toEqual(['2026-11-20 100.0000 USD']);
  });

  it('dos precios distintos el mismo día son un error de las dos filas; el mismo precio repetido, no', async () => {
    const f = await parse(await only([precio('2026-12-01', 100), precio('2026-12-01', 90), precio('2026-12-02', 95), precio('2026-12-02', 95)]));
    expect(errorsOf(f)).toEqual([expect.stringMatching(/^Precios 2: .*filas 2 y 3/), expect.stringMatching(/^Precios 3: .*filas 2 y 3/)]);
    expect(prices(f, 'Panel Demo PD-550')).toEqual(['2026-12-02 95.0000 USD']);
  });

  it('lo ambiguo o imposible es un error de su fila y las demás siguen', async () => {
    const rows = [
      precio('2026-12-01', '1.234'), precio('2026-12-02', '1,234'), precio('2026-12-03', 'mucho'), precio('2026-12-04', -3), precio('2026-12-05', 0),
      precio('3/12/2026', 10), precio('2026-02-30', 10), precio('2027-01-05', 10), precio('', 10), precio('2026-12-06', 10, { producto: '' }), precio('2026-12-07', '1.234,50'),
    ];
    const f = await parse(await only(rows));
    expect(f.rows.map((r) => r.errors[0] ?? null)).toEqual([
      expect.stringMatching(/ambiguo/), expect.stringMatching(/ambiguo/), expect.stringMatching(/no es un número/), expect.stringMatching(/negativo/), expect.stringMatching(/es 0/),
      expect.stringMatching(/ambigua/), expect.stringMatching(/fecha/i), expect.stringMatching(/fecha/i), expect.stringMatching(/fecha/i), expect.stringMatching(/producto/), null,
    ]);
    expect(prices(f, 'Panel Demo PD-550')).toEqual(['2026-12-07 1234.5000 USD']);
  });

  it('sin moneda clara se pregunta para todo el archivo: «Precio» o «Precio ($)» no se toman por USD', async () => {
    for (const label of ['Precio', 'Precio ($)']) {
      const header = PRECIOS_HEADER.map((h) => (h.startsWith('Precio') ? label : h));
      const buffer = await only([precio('2026-12-01', 100), precio('2026-12-02', '$90'), precio('2026-12-03', '80 USD')], header);
      const asked = await parse(buffer);
      expect(asked.needsCurrency).toBe(true);
      expect(asked.rows.map((r) => r.errors.length)).toEqual([1, 1, 0]);
      const answered = await parse(buffer, 'CUP');
      expect(answered.needsCurrency).toBe(false);
      expect(prices(answered, 'Panel Demo PD-550')).toEqual(['2026-12-01 100.0000 CUP', '2026-12-02 90.0000 CUP', '2026-12-03 80.0000 USD']);
    }
    // La celda contradice a la columna.
    expect(errorsOf(await parse(await only([precio('2026-12-01', '100 CUP')])))).toEqual([expect.stringMatching(/CUP.*USD/)]);
    // Dos columnas de precio: no se elige una.
    await expect(parse(await only([], ['Fecha', 'Producto', 'Vendedor', 'Precio (USD)', 'Precio (CUP)']))).rejects.toMatchObject({ code: 'IMPORT_AMBIGUOUS_COLUMNS' });
  });

  it('teléfonos y enlaces de contacto no pasan de aquí en claro, tampoco en los errores', async () => {
    const f = await parse(await only([
      precio('2026-12-01', 10, { producto: 'Panel llamar 5000 0246', nota: 'WhatsApp 50000246', condicion: 'cel 50000246', enlace: 'https://wa.me/5350000246' }),
      precio('2026-12-02', '50000246 llamar'),
      precio('tel 50000246', 10),
    ]));
    const { rows, offers } = f;
    expect(JSON.stringify({ rows, offers })).not.toMatch(/50000246|5000 0246/);
    expect(offers[0]).toMatchObject({ title: 'Panel llamar [teléfono]', url: null });
    expect(rows[0].warnings).toEqual([expect.stringMatching(/enlace/i)]);
  });
});

describe('Excel de ofertas de Revolico', () => {
  it('una oferta por anuncio y modelo, con su moneda; «sin precio» no es un error', async () => {
    const f = await parse(await buildRevolicoWorkbook());
    expect(f).toMatchObject({ format: 'REVOLICO', fileRate: '925.0000', needsCurrency: false });
    expect(errorsOf(f)).toEqual([]);
    expect(f.offers).toHaveLength(7);
    expect(f.offers[0]).toMatchObject({ key: '90000001:hp-85a', title: 'HP 85A', brand: 'HP', model: '85A', province: 'Plaza', phone: '50000001', privateSeller: true });
    expect(f.offers[0].observations).toMatchObject([{ date: '2026-11-20', amount: '10.0000', currency: 'USD' }]);
    expect(f.offers[3].observations).toMatchObject([{ amount: '11100.0000', currency: 'CUP' }]);
    expect(f.offers[5].key).toBe('90000001:hp-83a');
    expect(f.offers[6]).toMatchObject({ title: 'Brother TN-1050', observations: [], days: ['2026-11-24'] });
  });

  it('precio sin moneda se pregunta; el mismo anuncio y modelo otro día es su historial', async () => {
    const rows: RevolicoRow[] = [
      ['HP', '12A', 8, 'USD', 'Precio del anuncio', '2026-11-20', 'Plaza', '50000011', '91110001'],
      ['HP', '12A', 9, 'USD', 'Precio del anuncio', '2026-11-21', 'Plaza', '50000011', '91110001'],
      ['HP', '35A', 9, null, 'Precio del anuncio', '2026-11-21', 'Plaza', '50000013', '91110002'],
      ['HP', '36A', 9, '$', 'Precio del anuncio', '2026-11-21', 'Plaza', '50000013', '91110003'],
      ['HP', '37A', 9, 'dólares', 'Precio del anuncio', '2026-11-21', 'Plaza', '50000013', '91110004'],
      ['HP', '38A', 9, 'USD', 'Sin precio (a consultar)', '2026-11-21', 'Plaza', '50000013', '91110005'],
    ];
    const f = await parse(await buildRevolicoWorkbook(rows));
    expect(f.needsCurrency).toBe(true);
    expect(f.rows.map((r) => r.errors.length)).toEqual([0, 0, 1, 1, 1, 1]);
    expect(prices(f, 'HP 12A')).toEqual(['2026-11-20 8.0000 USD', '2026-11-21 9.0000 USD']);
    const answered = await parse(await buildRevolicoWorkbook(rows), 'USD');
    expect(answered.rows.map((r) => r.errors.length)).toEqual([0, 0, 0, 0, 1, 1]);
  });
});

describe('precio de reclamo y precio compartido', () => {
  it('Revolico: 1 o menos es «sin precio», con aviso; un precio para varios modelos queda señalado', async () => {
    const ad = (model: string, price: number | null, currency: string | null, origin: string, n: string, day = '2026-11-20'): RevolicoRow => ['HP', model, price, currency, origin, day, 'Plaza', '50000011', n];
    const shared = 'Precio único del anuncio (varios modelos)';
    const f = await parse(await buildRevolicoWorkbook([
      ad('12A', 1, 'USD', 'Precio del anuncio', '1'), ad('17A', 1, 'CUP', shared, '2'), ad('26A', 8, 'USD', shared, '3'), ad('30A', 8, 'USD', 'Precio por modelo en el texto', '3'),
      ad('26A', null, null, 'Sin precio (a consultar)', '3', '2026-11-22'),
    ]));
    expect(errorsOf(f)).toEqual([]);
    expect(f.offers.map((o) => [o.title, o.observations.length, o.sharedPrice])).toEqual([['HP 12A', 0, false], ['HP 17A', 0, false], ['HP 26A', 1, true], ['HP 30A', 1, false]]);
    expect(f.rows.slice(0, 2).map((r) => [r.price, r.warnings])).toEqual([[null, [expect.stringMatching(/reclamo/)]], [null, [expect.stringMatching(/reclamo/)]]]);
    expect(f.rows[2].warnings).toEqual([expect.stringMatching(/varios modelos/)]);
  });

  it('Precios: el de un particular no cuenta, tampoco en Evolución; el de una tienda sí', async () => {
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    const f = await parse(await buildSheets({
      Precios: [PRECIOS_HEADER, [d('2026-11-20'), 'Taco', 'Tienda Demo', 0.5], [d('2026-11-20'), 'Panel A', 'Ana (Revolico)', 1]],
      Evolución: [['Producto', 'Vendedor', d('2026-11-20'), d('2026-11-25')], ['Taco', 'Tienda Demo', 0.5, 1], ['Panel A', 'Ana (Revolico)', 1, 1]],
    }));
    expect(errorsOf(f)).toEqual([]);
    expect(prices(f, 'Taco')).toEqual(['2026-11-20 0.5000 USD', '2026-11-25 1.0000 USD']);
    expect(prices(f, 'Panel A')).toEqual([]);
    expect(f.rows[1].warnings).toEqual([expect.stringMatching(/reclamo/)]);
  });
});

describe('archivo', () => {
  it('sin las columnas conocidas: IMPORT_UNKNOWN_FORMAT; con más filas de la cuenta, se rechaza entero', async () => {
    await expect(parse(await buildSheets({ Hoja: [[null, 'Nombre', 'SKU']] }))).rejects.toMatchObject({ code: 'IMPORT_UNKNOWN_FORMAT' });
    const many = Array.from({ length: 5001 }, () => ['x', 'y', 'z', 1]);
    await expect(parse(await buildSheets({ Precios: [PRECIOS_HEADER, ...many] }))).rejects.toMatchObject({ code: 'IMPORT_TOO_MANY_ROWS' });
    await expect(parse(Buffer.from('PK\u0003\u0004 no es un excel'))).rejects.toMatchObject({ code: 'IMPORT_INVALID_FILE' });
  });

  it('dice qué hojas no ha leído', async () => {
    const f = await parse(await buildRevolicoWorkbook(revolicoRows()));
    expect(f.sheets).toEqual(['Ofertas']);
    expect(f.ignoredSheets).toEqual(['Resumen por modelo', 'Notas']);
    expect((await parse(await only(preciosRows()))).ignoredSheets).toEqual([]);
  });
});

describe('importes y fechas', () => {
  it.each([
    ['1,300.50', '1300.5000', null], ['1.300,50', '1300.5000', null], ['1 300,5', '1300.5000', null], ['1.234.567', '1234567.0000', null], ['2,5', '2.5000', null],
    ['0,125', '0.1250', null], ['12 USD', '12.0000', 'USD'], ['US$ 12', '12.0000', 'USD'], ['1500 cup', '1500.0000', 'CUP'], ['$12', '12.0000', null], ['–', null, null], ['', null, null], [126.65, '126.6500', null],
  ])('%s', (input, value, currency) => {
    expect(parseAmount(input)).toEqual({ ok: true, value, currency });
  });
  it.each(['1.234', '1,234', '$1.234', 'mucho', '10-12', '12 50', '1,23,456', '1e5', -3, '-3', 0, '0', true, 1e21])('%s no vale', (input) => {
    expect(parseAmount(input)).toMatchObject({ ok: false });
  });
  it('fechas', () => {
    expect(parseDay('2026-11-23')).toEqual({ ok: true, day: '2026-11-23' });
    expect(parseDay('23/11/2026')).toEqual({ ok: true, day: '2026-11-23' });
    expect(parseDay('5/5/2026')).toEqual({ ok: true, day: '2026-05-05' });
    expect(parseDay(new Date('2026-12-18T00:00:00Z'))).toEqual({ ok: true, day: '2026-12-18' });
    for (const bad of ['3/12/2026', 'ayer', '2026-02-30', '11/23/2026', 45000, null, new Date(NaN)]) expect(parseDay(bad)).toMatchObject({ ok: false });
  });
});
