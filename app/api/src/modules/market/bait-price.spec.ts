import { isBaitPrice, isPrivateSeller } from './bait-price.js';

describe('precio de reclamo', () => {
  it.each([['1', 'USD'], ['0.5', 'EUR'], ['1.0000', 'CUP'], ['1.00004', 'USD'], ['1', ' mlc ']])('%s %s de un particular no es un precio', (amount, currency) => {
    expect(isBaitPrice({ amount, currency }, true)).toBe(true);
    // Una tienda sí vende piezas pequeñas a un dólar o menos.
    expect(isBaitPrice({ amount, currency }, false)).toBe(false);
  });
  it.each([['1.01', 'USD'], ['250', 'CUP'], ['1', 'MXN']])('%s %s sí lo es', (amount, currency) => {
    expect(isBaitPrice({ amount, currency }, true)).toBe(false);
  });
  it('particular: un canal de compraventa o algo de Revolico; el nombre de una web solo cuenta en su dominio', () => {
    expect(isPrivateSeller({ channelType: 'COMPRAVENTA' })).toBe(true);
    expect(isPrivateSeller({ channelType: 'IMPORTACION', channelUrl: 'importacion:revolico' })).toBe(true);
    expect(isPrivateSeller({ url: 'https://www.revolico.com/item/x-1' })).toBe(true);
    expect(isPrivateSeller({ seller: 'Anunciante (Revolico)' })).toBe(true);
    expect(isPrivateSeller({ channelType: 'COMPETIDOR', channelUrl: 'https://tienda.example', url: 'https://tienda.example/p/no-revolico', seller: 'Tienda' })).toBe(false);
  });
});
