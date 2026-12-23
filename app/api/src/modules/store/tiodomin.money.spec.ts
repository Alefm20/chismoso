import { formattedAmount, formattedPrice, readAmount, readQuantity } from './tiodomin.money.js';

describe('importes de TioDomin como decimal exacto', () => {
  it.each([
    [120.5, '120.5'],
    [0.1, '0.1'],
    ['1250.00', '1250'],
    ['0.0700', '0.07'],
    [12345678901.25, '12345678901.25'],
  ])('%j → %s', (raw, value) => {
    expect(readAmount(raw)).toEqual({ value });
  });

  it.each([
    [null, 'PRICE_MISSING'],
    [undefined, 'PRICE_MISSING'],
    ['', 'PRICE_MISSING'],
    [0, 'PRICE_ZERO'],
    ['0.00', 'PRICE_ZERO'],
    [-5, 'PRICE_INVALID'],
    [1e21, 'PRICE_INVALID'],
    [0.1 + 0.2, 'PRICE_INVALID'],
    ['1,250', 'PRICE_INVALID'],
    ['abc', 'PRICE_INVALID'],
  ])('%j no se inventa: %s', (raw, warning) => {
    expect(readAmount(raw)).toEqual({ warning });
  });

  it('texto con símbolo delante o detrás, suelto o en rango', () => {
    expect(formattedPrice('$1,250.00')).toEqual({ symbol: '$', amounts: ['1250.00'] });
    expect(formattedPrice('99.90 CUP')).toEqual({ symbol: 'CUP', amounts: ['99.90'] });
    expect(formattedPrice('$10.00 - $1,020.50')).toEqual({ symbol: '$', amounts: ['10.00', '1020.50'] });
    for (const text of [null, '', 'consultar', '$10,00', '$10.00 - €20.00', '$-5.00', '$1.00 $2.00'])
      expect(formattedPrice(text)).toBeNull();
  });

  it('un texto formateado de un número redondea a dos decimales', () => {
    expect(formattedAmount('120.5')).toBe('120.50');
    expect(formattedAmount('1.005')).toBe('1.01');
    expect(formattedAmount('9.999')).toBe('10.00');
    expect(formattedAmount('0.07')).toBe('0.07');
  });

  it('cantidades: admiten 0 y negativos; lo ausente es null, nunca 0', () => {
    expect(readQuantity(0)).toBe('0');
    expect(readQuantity(-3)).toBe('-3');
    expect(readQuantity('2.50')).toBe('2.5');
    expect(readQuantity(null)).toBeNull();
    expect(readQuantity('x')).toBeNull();
  });

  it.each([
    [10.1 - 3.2, '6.9'],
    ['6.8999999999999995', '6.9'],
    [0.3 - 0.2 - 0.1, '0'],
    [3.2 - 10.1, '-6.9'],
    [2.12345, '2.1235'],
    [1200, '1200'],
  ])('cantidad con cola de coma flotante: %j → %s', (raw, value) => {
    expect(readQuantity(raw)).toBe(value);
  });

  it.each([[1e21], [Number.NaN], ['1,5'], ['0x10'], [''], [true]])('cantidad ilegible: %j → null', (raw) => {
    expect(readQuantity(raw)).toBeNull();
  });
});
