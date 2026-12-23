import { describe, expect, it } from 'vitest';
import { MAX_ROWS, parseRatesCsv, parseRatesFile } from './fx-import.js';

describe('parseRatesCsv', () => {
  it('lee punto y coma con coma decimal y marca errores por fila', () => {
    const rows = parseRatesCsv('fecha;desde;hasta;tasa\n2026-12-01;usd;CUP;300,5\n2026-13-01;USD;CUP;1\n');
    expect(rows[0]).toMatchObject({ date: '2026-12-01', from: 'USD', rate: '300.5', ok: true });
    expect(rows[1].ok).toBe(false);
  });
  it.each(['2026-02-30', '2026-04-31', '2025-02-29'])('la fecha imposible %s es un error, no se pasa al mes siguiente', (date) => {
    expect(parseRatesCsv(`fecha,desde,hasta,tasa\n${date},USD,CUP,300`)[0]).toMatchObject({ ok: false, error: expect.stringContaining('Fecha') });
  });
  it.each(['0', '0.0000', '-1', '300.12345', '1e3', '=1+1', 'NaN', ''])('la tasa %j es un error', (rate) => {
    expect(parseRatesCsv(`fecha,desde,hasta,tasa\n2026-12-01,USD,CUP,${rate}`)[0]).toMatchObject({ ok: false, error: expect.stringContaining('Tasa') });
  });
  it.each(['1,234', '1.234', '300,125'])('con punto y coma, %s puede ser miles o decimales: se rechaza en vez de adivinar', (rate) => {
    expect(parseRatesCsv(`fecha;desde;hasta;tasa\n2026-12-01;USD;CUP;${rate}`)[0]).toMatchObject({ ok: false, error: expect.stringContaining('ambigua') });
  });
  it.each([['1,2340', '1.2340'], ['0,125', '0.125'], ['1234,567', '1234.567'], ['300.5', '300.5']])('con punto y coma, %s se lee %s', (rate, expected) => {
    expect(parseRatesCsv(`fecha;desde;hasta;tasa\n2026-12-01;USD;CUP;${rate}`)[0]).toMatchObject({ ok: true, rate: expected });
  });
  it.each([
    ['coma', '2026-12-01,USD,CUP,300,5'],
    ['coma', '2026-12-01,EUR,USD,1,08'],
    ['coma', '2026-12-01,USD,CUP,1,234.50'],
    ['punto y coma', '2026-12-01;USD;CUP;300,5;9'],
  ])('separador %s: la fila %s trae más celdas que la cabecera y es un error, no una tasa truncada', (sep, line) => {
    const header = ['fecha', 'desde', 'hasta', 'tasa'].join(sep === 'coma' ? ',' : ';');
    expect(parseRatesCsv(`${header}\n${line}`)[0]).toMatchObject({ ok: false, errorCode: 'FX_ROW_CELLS', error: expect.stringMatching(/300\.5.*300,5/) });
  });
  it.each(['fecha,desde,hasta,tasa,', 'fecha,desde,hasta,tasa,nota'])('con la cabecera %s tampoco se trunca la tasa', (header) => {
    expect(parseRatesCsv(`${header}\n2026-12-01,USD,CUP,300,5,`)[0]).toMatchObject({ ok: false, errorCode: 'FX_ROW_CELLS' });
  });
  it.each([
    ['fecha,desde,hasta,tasa,nota', '2026-12-01,USD,CUP,300,5'],
    ['fecha,desde,hasta,tasa,nota,otra', '2026-12-01,EUR,USD,1,08,cierre'],
  ])('con la cabecera %s, una tasa partida por su coma no pasa por entera: %s', (header, line) => {
    expect(parseRatesCsv(`${header}\n${line}`)[0]).toMatchObject({ ok: false, errorCode: 'FX_ROW_CELLS' });
  });
  it('una nota con cifras vale si la tasa lleva punto o las columnas van con punto y coma', () => {
    expect(parseRatesCsv('fecha,desde,hasta,tasa,nota\n2026-12-01,USD,CUP,300.0,5')[0]).toMatchObject({ ok: true, rate: '300.0' });
    expect(parseRatesCsv('fecha;desde;hasta;tasa;nota\n2026-12-01;USD;CUP;300;5')[0]).toMatchObject({ ok: true, rate: '300' });
  });
  it('con comas, 1.234 es 1.234', () => {
    expect(parseRatesCsv('fecha,desde,hasta,tasa\n2026-12-01,EUR,USD,1.234')[0]).toMatchObject({ ok: true, rate: '1.234' });
  });
  it('el CUP nunca es el origen: la fila explica cómo cargarla', () => {
    const rows = parseRatesCsv('fecha,desde,hasta,tasa\n2026-12-01,cup,USD,0.0033\n2026-12-01,USD,CUP,300');
    expect(rows[0]).toMatchObject({ ok: false, errorCode: 'FX_CUP_ORIGIN', error: expect.stringContaining('USD→CUP') });
    expect(rows[1].ok).toBe(true);
  });
  it.each([
    ['1999-12-31', false],
    ['2000-01-01', true],
    ['2026-12-23', true], // mañana en Cuba: allí aún es 22
    ['2026-12-24', false],
    ['2062-12-01', false],
    ['0001-12-01', false],
  ])('la fecha %s, el 22 por la noche en Cuba: aceptada = %s', async (date, ok) => {
    const now = new Date('2026-12-23T03:00:00Z');
    const content = `fecha,desde,hasta,tasa\n${date},USD,CUP,300`;
    for (const [row] of [parseRatesCsv(content, now), await parseRatesFile('csv', content, now)]) {
      expect(row).toMatchObject({ ok, errorCode: ok ? null : 'FX_DATE_RANGE' });
    }
  });
  it.each(['fecha,desde,hasta,tasa,rate', 'fecha,desde,hasta,Tasa,tasa', 'fecha,date,desde,hasta,tasa'])('la cabecera %s repite una columna: no se elige una sin avisar', (header) => {
    expect(() => parseRatesCsv(`${header}\n2026-12-01,USD,CUP,300,400`)).toThrow(expect.objectContaining({ code: 'FX_IMPORT_COLUMNS', message: expect.stringContaining('repetida') }));
  });
  it('los separadores vacíos al final y las columnas con cabecera propia no molestan', () => {
    expect(parseRatesCsv('fecha,desde,hasta,tasa\n2026-12-01,USD,CUP,300,,')[0]).toMatchObject({ ok: true, rate: '300' });
    expect(parseRatesCsv('fecha,desde,hasta,tasa,nota\n2026-12-01,USD,CUP,300.5,cierre')[0]).toMatchObject({ ok: true, rate: '300.5' });
  });
  it('corta al superar el máximo de filas sin leer el resto', () => {
    const body = Array.from({ length: MAX_ROWS + 1 }, () => '2026-12-01,USD,CUP,1').join('\n');
    expect(() => parseRatesCsv(`fecha,desde,hasta,tasa\n${body}`)).toThrow(/Máximo 5000/);
    expect(parseRatesCsv(`fecha,desde,hasta,tasa\n${body.split('\n').slice(0, MAX_ROWS).join('\n')}`)).toHaveLength(MAX_ROWS);
  });
});

describe('parseRatesFile .xlsx', () => {
  async function xlsx(rows: unknown[][]): Promise<string> {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tasas');
    rows.forEach((r) => ws.addRow(r));
    return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  }

  it('lee la primera hoja: fechas de Excel, monedas, tasa numérica o fórmula (solo el resultado)', async () => {
    const content = await xlsx([
      [],
      ['Fecha', 'Desde', 'Hasta', 'Tasa'],
      [new Date(Date.UTC(2026, 11, 1)), 'usd', 'CUP', 300.5],
      ['2026-12-02', 'USD', 'CUP', { formula: 'A1*2', result: 310 }],
      ['2026-13-01', 'USD', 'CUP', 1],
    ]);
    const rows = await parseRatesFile('xlsx', content);
    expect(rows.map((r) => [r.line, r.date, r.from, r.rate, r.ok])).toEqual([
      [3, '2026-12-01', 'USD', '300.5', true],
      [4, '2026-12-02', 'USD', '310', true],
      [5, '2026-13-01', 'USD', '1', false],
    ]);
  });

  it('una tasa escrita como texto con tres decimales es ambigua; la celda numérica 1.234 vale', async () => {
    const day = (i: number) => `2026-12-0${i + 1}`;
    const texts = ['1.234', '1,234', { formula: 'A1', result: '1.234' }, { richText: [{ text: '1.' }, { text: '234' }] }];
    const bad = await parseRatesFile('xlsx', await xlsx([['fecha', 'desde', 'hasta', 'tasa'], ...texts.map((t, i) => [day(i), 'USD', 'CUP', t])]));
    expect(bad.map((r) => [r.ok, r.errorCode])).toEqual(texts.map(() => [false, 'FX_AMBIGUOUS_RATE']));
    const good = [1.234, { formula: 'A1', result: 1.234 }, '1.2340', '1234', '0.125'];
    const rows = await parseRatesFile('xlsx', await xlsx([['fecha', 'desde', 'hasta', 'tasa'], ...good.map((t, i) => [day(i), 'USD', 'CUP', t])]));
    expect(rows.map((r) => [r.ok, r.rate])).toEqual([[true, '1.234'], [true, '1.234'], [true, '1.2340'], [true, '1234'], [true, '0.125']]);
  });

  it.each(['hidden', 'veryHidden'] as const)('una hoja oculta (%s) no se lee: manda la primera visible', async (state) => {
    const ExcelJS = (await import('exceljs')).default;
    const book = async (withVisible: boolean) => {
      const wb = new ExcelJS.Workbook();
      const sheets = [wb.addWorksheet('Vieja', { state }), ...(withVisible ? [wb.addWorksheet('Tasas')] : [])];
      sheets.forEach((ws, i) => ws.addRows([['fecha', 'desde', 'hasta', 'tasa'], ['2026-12-01', 'USD', 'CUP', i === 0 ? 24 : 420]]));
      return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    };
    expect((await parseRatesFile('xlsx', await book(true))).map((r) => r.rate)).toEqual(['420']);
    await expect(parseRatesFile('xlsx', await book(false))).rejects.toMatchObject({ code: 'FX_IMPORT_EMPTY' });
  });

  it('una fecha de Excel fuera de rango es un error de su fila, no tumba la importación', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tasas');
    ws.addRow(['fecha', 'desde', 'hasta', 'tasa']);
    ws.addRow([1e12, 'USD', 'CUP', 300]).getCell(1).numFmt = 'yyyy-mm-dd';
    const rows = await parseRatesFile('xlsx', Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'));
    expect(rows[0]).toMatchObject({ ok: false, error: expect.stringContaining('Fecha') });
  });

  it('sin columnas esperadas, archivo que no es xlsx o bomba zip: 422 con código', async () => {
    await expect(parseRatesFile('xlsx', await xlsx([['a', 'b'], [1, 2]]))).rejects.toMatchObject({ code: 'FX_IMPORT_COLUMNS' });
    await expect(parseRatesFile('xlsx', Buffer.from('no es un excel, es texto plano').toString('base64'))).rejects.toMatchObject({ code: 'IMPORT_INVALID_FILE' });
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0xffff, 10);
    await expect(parseRatesFile('xlsx', eocd.toString('base64'))).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
  });
});
