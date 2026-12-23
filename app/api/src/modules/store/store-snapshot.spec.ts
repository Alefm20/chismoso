import type { StoreItem } from './store.gateway.js';
import {
  dailyDue,
  mergePhoto,
  photoOf,
  type Photo,
  soldInDay,
} from './store-snapshot.js';

const item = (extra: Partial<StoreItem> = {}): StoreItem => ({
  externalId: 'product:1',
  kind: 'product',
  slug: 'uno',
  sku: 'P-1',
  name: 'Uno',
  brand: null,
  categories: [],
  currency: 'USD',
  regularPrice: '150',
  salePrice: '120.5',
  priceRange: null,
  hasVariants: false,
  available: true,
  stock: '7',
  sold: '40',
  warnings: [],
  ...extra,
});
const photo = (extra: Partial<StoreItem> = {}): Photo => photoOf(item(extra));

describe('photoOf', () => {
  it('lleva cada dato a su columna y conserva null como «no se sabe»', () => {
    expect(
      photoOf(
        item({
          salePrice: null,
          priceRange: { min: '10', max: '20' },
          stock: null,
          sold: null,
          available: null,
          warnings: ['VARIANT_STOCK_UNKNOWN'],
        }),
      ),
    ).toEqual({
      currency: 'USD',
      price: '150.0000',
      salePrice: null,
      priceFrom: '10.0000',
      priceTo: '20.0000',
      available: null,
      stock: null,
      sold: null,
      warnings: ['VARIANT_STOCK_UNKNOWN'],
    });
  });

  it('lo que no cabe en la columna queda en null con su aviso', () => {
    const big = '999999999999999';
    expect(photo({ salePrice: big, stock: big, sold: big })).toMatchObject({
      price: '150.0000',
      salePrice: null,
      stock: null,
      sold: null,
      warnings: ['PRICE_INVALID', 'STOCK_INVALID', 'SOLD_INVALID'],
    });
  });
});

describe('mergePhoto: otra lectura el mismo día', () => {
  it('lo nuevo sustituye a lo anterior', () => {
    const next = photo({ salePrice: '99', stock: '5', sold: '42' });
    expect(mergePhoto(photo(), next)).toEqual(next);
  });

  it('una lectura sin cuenta no borra existencias ni vendidos', () => {
    const next = photo({ salePrice: '99', stock: null, sold: null });
    expect(mergePhoto(photo(), next)).toMatchObject({
      salePrice: '99.0000',
      stock: '7.0000',
      sold: '40.0000',
      warnings: [],
    });
  });

  it('un precio que no se pudo leer no borra el bueno ni deja su aviso', () => {
    const next = photo({
      regularPrice: null,
      salePrice: null,
      stock: '5',
      warnings: ['CURRENCY_MISMATCH'],
    });
    expect(mergePhoto(photo(), next)).toMatchObject({
      price: '150.0000',
      salePrice: '120.5000',
      stock: '5.0000',
      warnings: [],
    });
  });

  it('sin precio normal se conserva el anterior solo si el de venta es el mismo', () => {
    const unknown = { regularPrice: null, warnings: ['REGULAR_PRICE_UNKNOWN' as const] };
    expect(mergePhoto(photo(), photo(unknown)).price).toBe('150.0000');
    expect(mergePhoto(photo(), photo({ ...unknown, salePrice: '99' }))).toMatchObject({
      price: null,
      salePrice: '99.0000',
      warnings: ['REGULAR_PRICE_UNKNOWN'],
    });
  });

  it('un 0 dudoso no pisa unas existencias ciertas; uno cierto, sí', () => {
    const doubtful = photo({ stock: '0', warnings: ['STOCK_ZERO_UNCERTAIN'] });
    expect(mergePhoto(photo(), doubtful)).toMatchObject({ stock: '7.0000', warnings: ['STOCK_FROM_EARLIER_READ'] });
    expect(mergePhoto(photo(), photo({ stock: '0' })).stock).toBe('0.0000');
    expect(mergePhoto(doubtful, doubtful)).toEqual(doubtful);
  });

  it('agotado entre dos lecturas: conserva las existencias de antes, pero lo dice', () => {
    const soldOut = photo({ available: false, stock: '0', sold: '47', warnings: ['STOCK_ZERO_UNCERTAIN'] });
    const kept = mergePhoto(photo(), soldOut);
    expect(kept).toMatchObject({ available: false, stock: '7.0000', sold: '47.0000', warnings: ['STOCK_FROM_EARLIER_READ'] });
    // Otra lectura igual no lo repite, y una con existencias ciertas lo quita.
    expect(mergePhoto(kept, soldOut)).toEqual(kept);
    expect(mergePhoto(kept, photo({ stock: '3' }))).toMatchObject({ stock: '3.0000', warnings: [] });
  });

  it('sin inventario y no disponible: lo mismo; disponible, sin aviso', () => {
    const noAccount = { stock: null, sold: null };
    expect(mergePhoto(photo(), photo({ ...noAccount, available: false }))).toMatchObject({
      available: false,
      stock: '7.0000',
      warnings: ['STOCK_FROM_EARLIER_READ'],
    });
    expect(mergePhoto(photo(), photo({ ...noAccount, available: true })).warnings).toEqual([]);
  });

  it('una lectura mejor completa la anterior y quita sus avisos', () => {
    const poor = photo({ salePrice: null, regularPrice: null, stock: null, sold: null, warnings: ['PRICE_INVALID', 'STOCK_INVALID', 'SOLD_INVALID'] });
    expect(mergePhoto(poor, photo())).toEqual(photo());
  });
});

describe('soldInDay', () => {
  const at = (day: string, sold: string | null) => ({ day: new Date(`${day}T00:00:00Z`), sold });
  it.each([
    ['sin foto anterior', null, at('2026-12-02', '40'), null, 'PRIMERA_FOTO'],
    ['día siguiente', at('2026-12-01', '40'), at('2026-12-02', '42.5'), '2.5000', null],
    ['nada vendido es 0', at('2026-12-01', '40'), at('2026-12-02', '40'), '0.0000', null],
    ['el acumulado baja', at('2026-12-01', '40'), at('2026-12-02', '39'), null, 'ACUMULADO_BAJA'],
    ['faltan días', at('2026-12-01', '40'), at('2026-12-03', '45'), null, 'HUECO_DE_DIAS'],
    ['ayer sin dato', at('2026-12-01', null), at('2026-12-02', '45'), null, 'SIN_DATO'],
    ['hoy sin dato', at('2026-12-01', '40'), at('2026-12-02', null), null, 'SIN_DATO'],
    ['cambio de mes', at('2026-11-30', '1'), at('2026-12-01', '3'), '2.0000', null],
  ])('%s', (_, previous, current, sold, note) => {
    expect(soldInDay(previous, current)).toEqual({ soldInDay: sold, soldNote: note });
  });
});

describe('dailyDue: la lectura diaria, en hora de Cuba', () => {
  // 2026-12-10 en Cuba es UTC−5.
  const now = new Date('2026-12-10T15:00:00Z');
  const run = (startedAt: string, status: string, catalog: string | null, inventory: string | null = 'COMPLETA') => ({
    startedAt: new Date(startedAt),
    status: status as 'COMPLETADA',
    catalogState: catalog as 'COMPLETA',
    inventoryState: inventory as 'COMPLETA',
  });
  it.each([
    ['sin lecturas, pasada la hora', now, [], true],
    ['antes de las 6 en Cuba', new Date('2026-12-10T10:59:00Z'), [], false],
    ['a las 6 en Cuba', new Date('2026-12-10T11:00:00Z'), [], true],
    ['a las 23 en Cuba, otro día en UTC, ya leída', new Date('2026-12-11T04:00:00Z'), [run('2026-12-10T11:00:00Z', 'COMPLETADA', 'COMPLETA')], false],
    ['la de ayer en Cuba no cuenta', now, [run('2026-12-10T04:00:00Z', 'COMPLETADA', 'COMPLETA')], true],
    ['sin cuenta y completa', now, [run('2026-12-10T11:00:00Z', 'COMPLETADA', 'COMPLETA', 'SIN_CONFIGURAR')], false],
    ['fallida hace poco', now, [run('2026-12-10T14:30:00Z', 'FALLIDA', null)], false],
    ['fallida hace más de una hora', now, [run('2026-12-10T13:30:00Z', 'FALLIDA', null)], true],
    ['parcial hace más de una hora', now, [run('2026-12-10T13:30:00Z', 'COMPLETADA', 'PARCIAL')], true],
    ['existencias a medias', now, [run('2026-12-10T13:30:00Z', 'COMPLETADA', 'COMPLETA', 'PARCIAL')], true],
    ['tres intentos', now, ['11', '12', '13'].map((h) => run(`2026-12-10T${h}:00:00Z`, 'FALLIDA', null)), false],
  ])('%s', (_, at, runs, due) => {
    expect(dailyDue(runs, at)).toBe(due);
  });
});
