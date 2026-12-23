import { changePct } from './price-changes.js';

const p = (amount: string, currency: string, usd: string | null = null) => ({ amount, currency, usd });

describe('cuánto cambió un precio', () => {
  it('en la misma moneda, con un decimal', () => {
    expect(changePct(p('130.0000', 'USD'), p('125.0000', 'USD'))).toBe(-3.8);
  });
  it('en monedas distintas compara en USD, y sin USD no inventa nada', () => {
    expect(changePct(p('100', 'USD', '100'), p('50400', 'CUP', '120'))).toBe(20);
    expect(changePct(p('100', 'USD', '100'), p('50400', 'CUP'))).toBeNull();
  });
  it('desde cero no hay porcentaje', () => {
    expect(changePct(p('0', 'USD'), p('5', 'USD'))).toBeNull();
  });
});
