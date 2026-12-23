// Archivos pequeños que piden mucho trabajo: se leen en un proceso aparte con la
// memoria y el tiempo limitados, para que un fallo no se lleve las demás pruebas.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rawRow, rawXlsx } from '../../../test/fixtures/raw-xlsx.js';
import { parseRatesCsv } from './fx-import.js';

const ROOT = join(import.meta.dirname, '../../..');
const SCRIPT = `
  import { readFileSync } from 'node:fs';
  const { parseRatesFile } = await import(${JSON.stringify(`file://${join(ROOT, 'src/modules/fx/fx-import.js')}`)});
  const [format, path] = process.argv.slice(1);
  const rows = await parseRatesFile(format, readFileSync(path, 'utf8'));
  console.log(JSON.stringify({ rows: rows.length, ok: rows.filter((r) => r.ok).length, size: JSON.stringify(rows).length }));
`;

describe('importación con memoria y tiempo limitados', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'tasas-limites-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function parseLimited(format: 'csv' | 'xlsx', content: string) {
    const path = join(dir, format);
    writeFileSync(path, content);
    const args = ['--max-old-space-size=256', '--import', join(ROOT, 'test/fixtures/ts-hooks.mjs'), '--input-type=module', '-e', SCRIPT, format, path];
    const { stdout } = await promisify(execFile)(process.execPath, args, { cwd: ROOT, timeout: 15_000 });
    return JSON.parse(stdout) as { rows: number; ok: number; size: number };
  }

  it('un .xlsx con un texto de 1 MB repetido en 3.000 filas', async () => {
    const cells = (r: number) => ['A', 'B', 'C', 'D'].map((c) => `<c r="${c}${r}" t="s"><v>0</v></c>`).join('');
    const body = Array.from({ length: 3000 }, (_, i) => `<row r="${i + 2}">${cells(i + 2)}</row>`).join('');
    const file = rawXlsx(rawRow(1, 'fecha', 'desde', 'hasta', 'tasa') + body, { shared: ['a'.repeat(1024 * 1024)] });
    expect(file.length).toBeLessThan(100_000);
    const res = await parseLimited('xlsx', file.toString('base64'));
    expect(res).toMatchObject({ rows: 3000, ok: 0 });
    expect(res.size).toBeLessThan(2_000_000);
  }, 20_000);

  it('un CSV con una cabecera de 1,8 millones de columnas y 5.000 filas', async () => {
    const content = `${','.repeat(1_800_000)}fecha,desde,hasta,tasa\n${'x\n'.repeat(5000)}`;
    expect(await parseLimited('csv', content)).toMatchObject({ rows: 5000, ok: 0 });
  }, 20_000);

  it('un CSV con un texto de 1 MB en cada columna no lo devuelve entero', () => {
    const big = 'a'.repeat(400_000);
    const [row] = parseRatesCsv(`fecha,desde,hasta,tasa\n${big},${big},${big},${big}`);
    expect(row.ok).toBe(false);
    expect(JSON.stringify(row).length).toBeLessThan(500);
  });

  it.each([',', ';'])('cortar un texto largo nunca lo convierte en una tasa válida (separador %s)', (sep) => {
    const row = (rate: string) => parseRatesCsv([['fecha', 'desde', 'hasta', 'tasa'].join(sep), ['2026-12-01', 'USD', 'CUP', rate].join(sep)].join('\n'))[0];
    for (const rate of [`300${' '.repeat(60)}5`, `${' '.repeat(39)}3005`, `${' '.repeat(38)}300.5`]) expect(row(rate), rate).toMatchObject({ ok: false });
    expect(row('300.5')).toMatchObject({ ok: true, rate: '300.5' });
  });
});
