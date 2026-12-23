// Unitarios de tasas: convert y rateAt (tabla de casos, límites de fecha,
// inversa, misma moneda y precisión decimal) contra un tx en memoria.
import { describe, expect, it } from 'vitest';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import type { TenantDb } from '../../core/prisma/tenant-db.js';
import { requestScope, type RequestCtx } from '../../core/context/request-context.js';
import { ExchangeRateService, todayIn } from './exchange-rate.service.js';

type Row = { seriesKey: string; from: string; to: string; date: string; rate: string };

function fakeTx(rows: Row[], usages: Record<string, string> = {}, archived: string[] = []): TenantTx {
  const series = [...new Set(rows.map((r) => r.seriesKey).concat(Object.values(usages)))].map((key) => ({ id: `id-${key}`, key, archivedAt: archived.includes(key) ? new Date() : null }));
  const fx = {
    exchangeRateSeries: {
      findUnique: async ({ where }: { where: { key: string } }) => series.find((s) => s.key === where.key) ?? null,
    },
    exchangeRate: {
      findFirst: async ({ where }: { where: { seriesId: string; from: string; to: string; date: { lte: Date } } }) => {
        const hit = rows
          .filter((r) => `id-${r.seriesKey}` === where.seriesId && r.from === where.from && r.to === where.to)
          .filter((r) => new Date(`${r.date}T00:00:00Z`) <= where.date.lte)
          .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
        return hit ? { rate: hit.rate, date: new Date(`${hit.date}T00:00:00Z`) } : null;
      },
    },
    tenantRateUsage: {
      findFirst: async ({ where }: { where: { usage: string } }) => {
        const key = usages[where.usage];
        return key ? { series: { key } } : null;
      },
    },
  };
  return fx as unknown as TenantTx;
}

const svc = new ExchangeRateService(undefined as never);
const ROWS: Row[] = [
  { seriesKey: 'ELTOQUE', from: 'USD', to: 'CUP', date: '2026-12-01', rate: '300' },
  { seriesKey: 'ELTOQUE', from: 'USD', to: 'CUP', date: '2026-12-15', rate: '320' },
  { seriesKey: 'BCC', from: 'USD', to: 'CUP', date: '2026-12-01', rate: '120' },
  { seriesKey: 'BCC', from: 'EUR', to: 'USD', date: '2026-12-01', rate: '1.0800' },
];

describe('ExchangeRateService.convert', () => {
  const tx = fakeTx(ROWS, { VENTAS: 'ELTOQUE', IMPORTACION: 'BCC' });

  it('usa la última tasa con fecha ≤ date', async () => {
    const r = await svc.convert({ amount: '100', from: 'USD', to: 'CUP', date: '2026-12-10', seriesKey: 'ELTOQUE' }, tx);
    expect(r).toEqual({ amount: '30000.0000', rate: '300.0000', rateDate: '2026-12-01', seriesKey: 'ELTOQUE', inverse: false });
  });

  it.each([
    ['2026-12-01', '30000.0000'],
    ['2026-12-14', '30000.0000'],
    ['2026-12-15', '32000.0000'],
    ['2027-06-01', '32000.0000'],
  ])('límite de fecha %s → %s', async (date, amount) => {
    const r = await svc.convert({ amount: '100', from: 'USD', to: 'CUP', date, seriesKey: 'ELTOQUE' }, tx);
    expect(r.amount).toBe(amount);
  });

  it('antes de la primera tasa responde FX_NO_RATE (no extrapola)', async () => {
    await expect(svc.convert({ amount: '100', from: 'USD', to: 'CUP', date: '2026-11-30', seriesKey: 'ELTOQUE' }, tx)).rejects.toMatchObject({
      code: 'FX_NO_RATE',
      status: 422,
    });
  });

  it('la serie depende del uso del tenant', async () => {
    const ventas = await svc.convert({ amount: '1', from: 'USD', to: 'CUP', date: '2026-12-10', usage: 'VENTAS' }, tx);
    const imp = await svc.convert({ amount: '1', from: 'USD', to: 'CUP', date: '2026-12-10', usage: 'IMPORTACION' }, tx);
    expect([ventas.seriesKey, ventas.amount]).toEqual(['ELTOQUE', '300.0000']);
    expect([imp.seriesKey, imp.amount]).toEqual(['BCC', '120.0000']);
  });

  it('sin serie ni uso configurado responde FX_NO_SERIES', async () => {
    await expect(svc.convert({ amount: '1', from: 'USD', to: 'CUP', date: '2026-12-10', usage: 'MERCADO' }, tx)).rejects.toMatchObject({
      code: 'FX_NO_SERIES',
      status: 422,
    });
    await expect(svc.convert({ amount: '1', from: 'USD', to: 'CUP', date: '2026-12-10', seriesKey: 'NOEXISTE' }, tx)).rejects.toMatchObject({
      code: 'FX_NO_SERIES',
    });
  });

  it('inversa 1/tasa marcada como tal', async () => {
    const r = await svc.convert({ amount: '30000', from: 'CUP', to: 'USD', date: '2026-12-10', seriesKey: 'ELTOQUE' }, tx);
    expect(r.amount).toBe('100.0000');
    expect(r.inverse).toBe(true);
    expect(r.rateDate).toBe('2026-12-01');
    const third = await svc.convert({ amount: '100', from: 'CUP', to: 'USD', date: '2026-12-10', seriesKey: 'ELTOQUE' }, tx);
    expect(third.amount).toBe('0.3333');
    expect(third.rate).toBe('0.0033333333'); // 1/300 con 10 decimales fijos
    const usd = await svc.convert({ amount: '108', from: 'USD', to: 'EUR', date: '2026-12-10', seriesKey: 'BCC' }, tx);
    expect([usd.amount, usd.inverse]).toEqual(['100.0000', true]);
  });

  it('misma moneda: importe tal cual con tasa 1 (sin consultar series)', async () => {
    const r = await svc.convert({ amount: '12.34567', from: 'USD', to: 'USD', date: '2020-01-01' }, fakeTx([]));
    expect(r).toMatchObject({ amount: '12.3457', rate: '1.0000', inverse: false, seriesKey: null });
  });

  it.each([
    // [importe, tasa, esperado]: sin errores de float
    ['0.1', '0.2', '0.0200'],
    ['0.3', '1', '0.3000'],
    ['0.00005', '1', '0.0001'], // HALF_UP
    ['0.00004', '1', '0.0000'],
    ['99999999999999.9999', '1', '99999999999999.9999'],
    ['12345678901234.5678', '320.1234', '3952140705171474.0417'],
    ['1.005', '1', '1.0050'],
    // más de 20 cifras significativas: ni se recorta ni se redondea dos veces
    ['99999999999999.9999', '99999999999999.9999', '9999999999999999980000000000.0000'],
    ['12345678901234.00004999', '1', '12345678901234.0000'],
    // importes negativos: la mitad se aleja de cero
    ['-0.00005', '1', '-0.0001'],
    ['-0.00004', '1', '0.0000'],
  ])('precisión: %s × %s = %s', async (amount, rate, expected) => {
    const t = fakeTx([{ seriesKey: 'MANUAL', from: 'USD', to: 'CUP', date: '2026-01-01', rate }]);
    const r = await svc.convert({ amount, from: 'USD', to: 'CUP', date: '2026-02-01', seriesKey: 'MANUAL' }, t);
    expect(r.amount).toBe(expected);
  });

  it('0.1 + 0.2 sumado con el resultado de convert da 0.3 exacto', async () => {
    const t = fakeTx([{ seriesKey: 'MANUAL', from: 'USD', to: 'CUP', date: '2026-01-01', rate: '1' }]);
    const a = await svc.convert({ amount: '0.1', from: 'USD', to: 'CUP', date: '2026-01-01', seriesKey: 'MANUAL' }, t);
    const b = await svc.convert({ amount: '0.2', from: 'USD', to: 'CUP', date: '2026-01-01', seriesKey: 'MANUAL' }, t);
    const { Prisma } = await import('../../generated/prisma/client.js');
    expect(new Prisma.Decimal(a.amount).plus(b.amount).toFixed(4)).toBe('0.3000');
  });
});

describe('ExchangeRateService.convert: entradas no válidas y casos límite', () => {
  const both = fakeTx([
    { seriesKey: 'BCC', from: 'USD', to: 'CUP', date: '2026-12-01', rate: '120' },
    { seriesKey: 'BCC', from: 'CUP', to: 'USD', date: '2026-12-10', rate: '0.0100' },
  ]);

  it('si la serie tiene las dos direcciones manda la directa, aunque la inversa sea más reciente', async () => {
    const r = await svc.convert({ amount: '1', from: 'USD', to: 'CUP', date: '2026-12-20', seriesKey: 'BCC' }, both);
    expect(r).toEqual({ amount: '120.0000', rate: '120.0000', rateDate: '2026-12-01', seriesKey: 'BCC', inverse: false });
  });

  it('la inversa tampoco usa una tasa posterior a la fecha', async () => {
    await expect(svc.convert({ amount: '1', from: 'CUP', to: 'USD', date: '2026-11-30', seriesKey: 'ELTOQUE' }, fakeTx(ROWS))).rejects.toMatchObject({ code: 'FX_NO_RATE' });
  });

  it.each(['2026-02-30', '2026-13-01', '23/12/2026', '2026-12-23T03:00:00Z', ''])('fecha %j: FX_INVALID_DATE, también con la misma moneda', async (date) => {
    for (const to of ['CUP', 'USD']) {
      await expect(svc.convert({ amount: '1', from: 'USD', to, date, seriesKey: 'BCC' }, both)).rejects.toMatchObject({ code: 'FX_INVALID_DATE', status: 422 });
    }
    await expect(svc.rateAt('BCC', 'USD', 'CUP', date, both)).rejects.toMatchObject({ code: 'FX_INVALID_DATE' });
  });

  it.each(['abc', '', '1e5', 'NaN', 'Infinity', '1,5', '0x10'])('importe %j: FX_INVALID_AMOUNT', async (amount) => {
    await expect(svc.convert({ amount, from: 'USD', to: 'CUP', date: '2026-12-20', seriesKey: 'BCC' }, both)).rejects.toMatchObject({ code: 'FX_INVALID_AMOUNT', status: 422 });
  });
});

describe('ExchangeRateService: series archivadas y tamaño del importe', () => {
  it('una serie archivada no convierte, ni pedida por su clave ni por el uso', async () => {
    const tx = fakeTx(ROWS, { VENTAS: 'ELTOQUE' }, ['ELTOQUE']);
    const input = { amount: '1', from: 'USD', to: 'CUP', date: '2026-12-20' };
    await expect(svc.convert({ ...input, seriesKey: 'ELTOQUE' }, tx)).rejects.toMatchObject({ code: 'FX_NO_SERIES', status: 422 });
    await expect(svc.convert({ ...input, usage: 'VENTAS' }, tx)).rejects.toMatchObject({ code: 'FX_NO_SERIES' });
    expect(await svc.rateAt('ELTOQUE', 'USD', 'CUP', '2026-12-20', tx)).toBeNull();
    expect((await svc.convert({ ...input, seriesKey: 'BCC' }, tx)).amount).toBe('120.0000');
  });

  it.each(['123456789012345', '1.123456789', '9'.repeat(80)])('importe %s: más cifras de las que admite la ruta, FX_INVALID_AMOUNT', async (amount) => {
    for (const to of ['CUP', 'USD']) {
      await expect(svc.convert({ amount, from: 'USD', to, date: '2026-12-20', seriesKey: 'BCC' }, fakeTx(ROWS))).rejects.toMatchObject({ code: 'FX_INVALID_AMOUNT' });
    }
  });
});

describe('ExchangeRateService sin tx', () => {
  const input = { amount: '1', from: 'USD', to: 'CUP', date: '2026-12-10', usage: 'VENTAS' as const };

  it('dentro de una petición usa TenantDb con la empresa de la sesión', async () => {
    const seen: string[] = [];
    const db = {
      run: (tenantId: string, fn: (tx: TenantTx) => Promise<unknown>) => {
        seen.push(tenantId);
        return fn(fakeTx(ROWS, { VENTAS: 'ELTOQUE' }));
      },
    } as unknown as TenantDb;
    const r = await requestScope.run({ tenantId: 'empresa-1' } as RequestCtx, () => new ExchangeRateService(db).convert(input));
    expect(r.amount).toBe('300.0000');
    expect(seen).toEqual(['empresa-1']);
  });

  it('fuera de una petición exige la transacción: no adivina la empresa', async () => {
    await expect(svc.convert(input)).rejects.toThrow(/TenantDb\.run/);
  });
});

describe('todayIn', () => {
  it.each([
    ['2026-12-23T04:59:59Z', '2026-12-22'], // invierno, UTC-5
    ['2026-12-23T05:00:00Z', '2026-12-23'],
    ['2026-07-15T03:59:59Z', '2026-07-14'], // verano, UTC-4
    ['2026-07-15T04:00:00Z', '2026-07-15'],
  ])('el día en Cuba de %s es %s', (instant, day) => {
    expect(todayIn('America/Havana', new Date(instant))).toBe(day);
  });


  it('usa la zona de negocio (America/Havana por defecto), no UTC', () => {
    const lateUtc = new Date('2026-12-23T03:00:00Z'); // 22:00 del 22 en La Habana
    expect(todayIn('America/Havana', lateUtc)).toBe('2026-12-22');
    expect(todayIn(null, lateUtc)).toBe('2026-12-22');
    expect(todayIn('Europe/Madrid', lateUtc)).toBe('2026-12-23');
    expect(todayIn('Zona/Inexistente', lateUtc)).toBe('2026-12-22');
  });
});

describe('ExchangeRateService.rateAt', () => {
  const tx = fakeTx(ROWS);
  it('devuelve la tasa vigente y su fecha', async () => {
    expect(await svc.rateAt('ELTOQUE', 'USD', 'CUP', '2026-12-31', tx)).toEqual({ rate: '320.0000', date: '2026-12-15' });
  });
  it('null si no hay tasa anterior o la serie no existe', async () => {
    expect(await svc.rateAt('ELTOQUE', 'USD', 'CUP', '2026-11-30', tx)).toBeNull();
    expect(await svc.rateAt('NOEXISTE', 'USD', 'CUP', '2026-12-31', tx)).toBeNull();
  });
  it('rateAt no aplica inversa', async () => {
    expect(await svc.rateAt('ELTOQUE', 'CUP', 'USD', '2026-12-31', tx)).toBeNull();
  });
});
