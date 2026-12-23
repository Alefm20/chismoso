import { canonicalUrl, parseWebUrl } from '../recipe/site-url.js';
import {
  compareDecimals,
  parseAmount,
  parseAvailability,
  parseCondition,
  parseCurrency,
} from './normalize.js';

describe('parseAmount', () => {
  it.each([
    ['1,234.56', '1234.56'],
    ['1.234,56', '1234.56'],
    ['1\u202f200 MLC', '1200'],
    ['Precio: 12 USD', '12'],
    ['25 MN', '25'],
    ['25 USD c/u', '25'],
    ['25 USD.', '25'],
    ['$ 1 250.00', '1250'],
    ['$\n1,234.56\nUSD', '1234.56'],
    ['$1\u00a0200,50 CUP', '1200.5'],
    ['USD 12.00', '12'],
    ['45€', '45'],
    ['1.234.567', '1234567'],
    ['12,5 MLC', '12.5'],
    ['0.500', '0.5'],
    ['1234.500', '1234.5'],
    ['007', '7'],
    ['99999999999999999999.99', '99999999999999999999.99'],
  ])('%s → %s', (text, value) => {
    expect(parseAmount(text)).toEqual({ value });
  });

  it.each([
    '1.234',
    '1,234',
    '10 USD / 3000 CUP',
    '10\n990',
    '10 - 20 USD',
    '99\n99\nUSD',
    '99\n.\n99\nUSD',
    '10.\n10',
    '$1 200',
    '100 200 CUP',
    'Pack 2 500 CUP',
  ])('ambiguo: %j', (text) => {
    expect(parseAmount(text)).toMatchObject({ error: 'AMBIGUOUS' });
  });

  it.each([
    'Consultar',
    '',
    '-5 USD',
    '-$5',
    '20 %',
    '1,23.45',
    '1.23.45',
    '1e3',
    '$.50',
    '.99 USD',
    ',99 €',
    '5 mil CUP',
    '10K CUP',
    '1.5 M',
    '1e1',
    '2E2',
    '$-5',
    '(5)',
    '–5',
    '0',
    '0.00 USD',
    '1,234.56.78',
    'Tóner 85 USD',
    '12 MXN',
    '25 USDCUP',
    '25 pesos',
    'Pack 2 500.00 CUP',
  ])('no es un importe: %j', (text) => {
    expect(parseAmount(text)).toHaveProperty('error');
  });

  it('el formato fijado por la receta resuelve la duda', () => {
    expect(parseAmount('$1,234', '.')).toEqual({ value: '1234' });
    expect(parseAmount('$1.234', '.')).toEqual({ value: '1.234' });
    expect(parseAmount('1.234', ',')).toEqual({ value: '1234' });
    expect(parseAmount('1.234,56', '.')).toHaveProperty('error');
    expect(parseAmount('1.234.56', '.')).toMatchObject({ error: 'INVALID' });
    expect(parseAmount('$1 200', '.')).toEqual({ value: '1200' });
    expect(parseAmount('1 200,50 CUP', ',')).toEqual({ value: '1200.5' });
    expect(parseAmount('Pack 2 500 CUP', '.')).toHaveProperty('error');
    expect(parseAmount('99\n990', '.')).toHaveProperty('error');
  });

  it('«Desde 10 USD» es un precio mínimo, no el precio', () => {
    expect(parseAmount('Desde 10 USD')).toMatchObject({
      error: 'INVALID',
      message: expect.stringContaining('mínimo'),
    });
  });
});

describe('parseCurrency', () => {
  it.each([
    ['12 USD', 'USD'],
    ['US$ 12', 'USD'],
    ['3000cup', 'CUP'],
    ['MLC 5', 'MLC'],
    ['5 €', 'EUR'],
    ['$12 USD', 'USD'],
    ['25 MN', 'CUP'],
  ])('%s → %s', (text, value) =>
    expect(parseCurrency(text)).toEqual({ value }),
  );

  it('no adivina: «$» solo, dos monedas o ninguna', () => {
    expect(parseCurrency('$12')).toMatchObject({ error: 'AMBIGUOUS' });
    expect(parseCurrency('10 USD / 3000 CUP')).toMatchObject({
      error: 'AMBIGUOUS',
    });
    expect(parseCurrency('12')).toMatchObject({ error: 'INVALID' });
    expect(parseCurrency('cupón 12')).toMatchObject({ error: 'INVALID' });
  });
});

describe('disponibilidad y estado', () => {
  it.each([
    ['https://schema.org/InStock', 'IN_STOCK'],
    ['http://schema.org/OutOfStock', 'OUT_OF_STOCK'],
    ['Agotado', 'OUT_OF_STOCK'],
    ['No está disponible', 'OUT_OF_STOCK'],
    ['Disponible', 'IN_STOCK'],
    ['0 disponibles', 'OUT_OF_STOCK'],
    ['10 disponibles', 'IN_STOCK'],
    ['7', 'IN_STOCK'],
    ['false', 'OUT_OF_STOCK'],
    ['PreOrder', 'PREORDER'],
    ['Not available', 'OUT_OF_STOCK'],
    ['No longer available', 'OUT_OF_STOCK'],
    ['Currently unavailable', 'OUT_OF_STOCK'],
    ['Indisponible', 'OUT_OF_STOCK'],
    ['No quedan unidades disponibles', 'OUT_OF_STOCK'],
    ['Disponible: 0', 'OUT_OF_STOCK'],
    ['Disponible: 5', 'IN_STOCK'],
    ['En stock', 'IN_STOCK'],
    ['Quedan 3 unidades', 'IN_STOCK'],
    ['Hay existencias', 'IN_STOCK'],
    ['Stock: 10', 'IN_STOCK'],
    ['Existencias: 5', 'IN_STOCK'],
    ['Más de 10 disponibles', 'IN_STOCK'],
    ['Producto disponible', 'IN_STOCK'],
    ['Disponibilidad: En stock', 'IN_STOCK'],
    ['Stock: 0', 'OUT_OF_STOCK'],
    ['Existencias: 0', 'OUT_OF_STOCK'],
    ['Disponibilidad: 0', 'OUT_OF_STOCK'],
    ['Producto no disponible', 'OUT_OF_STOCK'],
    ['Disponibilidad: Agotado', 'OUT_OF_STOCK'],
  ])('%s → %s', (text, value) =>
    expect(parseAvailability(text)).toEqual({ value }),
  );

  it('un texto desconocido nunca significa agotado', () => {
    expect(parseAvailability('Llámenos')).toMatchObject({ error: 'INVALID' });
  });

  it.each([
    'Próximamente disponible',
    'Disponible a partir de enero',
    'Casi agotado',
    'Consultar disponibilidad',
    'Agotado en tienda, disponible en almacén',
  ])('disponibilidad dudosa: %s', (text) => {
    expect(parseAvailability(text)).toHaveProperty('error');
  });

  it.each([
    ['https://schema.org/NewCondition', 'NEW'],
    ['Nuevo', 'NEW'],
    ['Como nuevo', 'USED'],
    ['Segunda mano', 'USED'],
    ['Reacondicionado', 'REFURBISHED'],
  ])('%s → %s', (text, value) =>
    expect(parseCondition(text)).toEqual({ value }),
  );

  it('estado contradictorio', () => {
    expect(parseCondition('Nuevo y usado')).toMatchObject({
      error: 'AMBIGUOUS',
    });
  });
});

describe('decimales y URL', () => {
  it('compara sin pasar por float', () => {
    expect(compareDecimals('9.5', '10')).toBe(-1);
    expect(compareDecimals('10.0', '10')).toBe(0);
    expect(
      compareDecimals('99999999999999999999.02', '99999999999999999999.01'),
    ).toBe(1);
  });

  it('la URL canónica quita seguimiento, fragmento y orden', () => {
    const url = parseWebUrl(
      '/p/85a?utm_source=x&v=2&fbclid=1&color=n#fotos',
      'https://Tienda.example',
    )!;
    expect(canonicalUrl(url)).toBe('https://tienda.example/p/85a?color=n&v=2');
  });

  it('solo http y https, sin credenciales', () => {
    for (const bad of [
      'javascript:alert(1)',
      'ftp://a.example/',
      'https://u:p@a.example/',
      'http://',
    ]) {
      expect(parseWebUrl(bad)).toBeUndefined();
    }
  });
});
