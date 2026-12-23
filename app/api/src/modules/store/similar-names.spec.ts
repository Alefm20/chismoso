import { describe, expect, it } from 'vitest';
import { createNameMatcher } from './similar-names.js';

const similar = (ours: string, theirs: string) => createNameMatcher([{ id: 'x', name: ours }])(theirs) !== null;

describe('nombres parecidos', () => {
  it.each([
    ['Tóner negro compatible con HP 12A', 'TONER HP 12A COMPATIBLE'],
    ['Tóner HP 12A', 'Toner Q2612A para HP LaserJet 1010'],
    ['Tóner HP 85A', 'Toner HP CE285A Negro'],
    ['Tóner Brother TN-1050', 'Toner Brother TN1050 negro'],
    ['Tóner Brother TN 1050', 'Toner compatible Brother TN-1050'],
    ['Tinta HP 664 negro', 'Tinta HP 664XL negro'],
    ['Panel solar Jinko 550 W', 'Panel solar Jinko 550W'],
    ['Cintas de impresora Epson', 'Cinta impresora Epson'],
    ['Tóner negro HP', 'Tóner HP 12A negro'],
    ['Cable', 'cable'],
  ])('«%s» y «%s» pueden ser el mismo', (a, b) => {
    expect(similar(a, b)).toBe(true);
    expect(similar(b, a)).toBe(true);
  });

  it.each([
    ['Tóner negro compatible con HP 12A', 'Tóner negro compatible con HP 17A'],
    ['Tóner HP 12A 2000 páginas', 'Tóner HP 17A 2000 páginas'],
    ['Tóner HP 85A', 'Tóner HP 185A'],
    ['Tóner Brother TN-1050', 'Tambor Brother DR-1050'],
    ['Tinta HP 662 negro', 'Tinta HP 664 negro'],
    ['Panel solar Jinko 450 W', 'Panel solar Jinko 550 W'],
    ['Panel JKM550 550W', 'Panel CS6W 550W'],
    ['Panel solar', 'Zapatos de trabajo'],
    ['Cable de cobre', 'Panel solar Jinko 550W'],
  ])('«%s» y «%s» son distintos', (a, b) => {
    expect(similar(a, b)).toBe(false);
    expect(similar(b, a)).toBe(false);
  });

  it('elige el más parecido, y sin palabras no hay parecido', () => {
    const match = createNameMatcher([{ id: 'otro', name: 'Tóner Canon 12A' }, { id: 'este', name: 'Tóner HP 12A negro' }]);
    expect(match('Toner HP 12A Negro')?.id).toBe('este');
    expect(match('***')).toBeNull();
  });
});
