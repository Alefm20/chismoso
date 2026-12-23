import type { ParsedMarketOffer } from './market-import.js';
import { commonModels, modelKey, soleModel } from './common-models.js';
import type { MasterForMatch } from './match-suggester.js';

const offer = (over: Partial<ParsedMarketOffer>): ParsedMarketOffer => ({
  key: 'k', title: '', brand: null, model: null, seller: null, phone: null, privateSeller: false, province: null, note: null, condition: null,
  url: null, category: 'Paneles', sharedPrice: false, observations: [], days: [], ...over,
});
const toner = (brand: string, model: string) => offer({ title: `${brand} ${model}`, brand, model, category: null });
const master = (brand: string, model: string, over: Partial<MasterForMatch> = {}): MasterForMatch => ({ id: `${brand} ${model}`, brand, model, aliases: [], attributes: {}, market: 'toners', ...over });

describe('modelos comunes de los Excel', () => {
  it('tóner: marca de la impresora y modelo, una vez aunque se escriba de dos formas; los tambores, aparte', () => {
    const found = commonModels([toner('HP', '85A'), toner('hp', '85a'), toner('HP', '85A'), toner('Brother', 'TN1050'), toner('Brother', 'TN-1050'), toner('Brother', 'TN-1050'), toner('HP', '32A')]);
    expect(found).toEqual([
      { brand: 'HP', model: '85A', path: 'toners/laser', category: null, measures: {} },
      { brand: 'Brother', model: 'TN-1050', path: 'toners/laser', category: null, measures: {} },
      { brand: 'HP', model: '32A', path: 'toners/drums', category: null, measures: {} },
    ]);
  });

  it('precios: solo marca y código inequívocos, con las medidas que dice el nombre', () => {
    const titles = (...list: string[]) => commonModels(list.map((title) => offer({ title }))).map((m) => [m.brand, m.model]);
    expect(titles('Marca Sol XX5-72HPH-550M, 550 W monofacial', 'Marca Sol XX5-72HPH-550M, 550 W (pallet)')).toEqual([['Marca Sol', 'XX5-72HPH-550M']]);
    expect(titles('Demo POW-LAB 5KU-SPLIT, 5 kW, 120-240 V')).toEqual([['Demo', 'POW-LAB 5KU-SPLIT']]);
    expect(titles(
      'Boviet 550 W bifacial (modelo no indicado)', 'Demo de pared, 51,2 V, 5,12 kWh', 'Kit DEMO 4 kW + 5,12 kWh', 'Kit DEMO XK-400, 4 kW', 'SPD Demo 600 VDC',
      'Conectores MC4 (marca no indicada)', 'Demo E.Flex portátil, 200 W', 'Base de panel tipo torre', 'Demo AB-100 (pallet)', 'AB-100, 5 kW',
    )).toEqual([]);
    expect(commonModels([offer({ title: 'Demo LP48100, 5,12 kWh', category: 'Baterías' }), offer({ title: 'Demo IV5048, 5 kW, 48 V, 220 V', category: 'Inversores' })]).map((m) => m.measures)).toEqual([{ kWh: 5.12 }, { W: 5000 }]);
    // La categoría del Excel («Materiales») no dice cuál es: la da el tipo de artículo.
    expect(commonModels([offer({ title: 'Breaker DEMO DCB-63, DC 63 A, 2P, 1000 V', category: 'Materiales' })])).toEqual([
      { brand: 'DEMO', model: 'DCB-63', path: 'materiales/protecciones/breakers', category: 'Materiales', measures: { A: 63, V: 1000 } },
    ]);
  });

  it('la clave no depende de guiones, espacios ni mayúsculas', () => {
    expect(modelKey('Brother', 'TN-1050')).toBe(modelKey('BROTHER', 'tn 1050'));
    expect(modelKey('HP', '85A')).not.toBe(modelKey('HP', '85X'));
  });
});

describe('modelo de un producto nuestro', () => {
  const masters = [master('HP', '85A'), master('HP', '35A'), master('HP', '78A'), master('HP', '26A'), master('HP', '12A'), master('Canon', 'NPG-32'), master('Canon', 'GPR-22'),
    master('Sol', 'SX-590', { market: 'energia', attributes: { potencia_w: 590 } })];
  const of = (name: string) => soleModel(name, masters)?.id ?? null;
  it('el único que lleva su nombre', () => {
    expect(of('Tóner negro compatible con HP 26A (CF226A) · 3 100 páginas')).toBe('HP 26A');
    expect(of('Tóner HP 12A')).toBe('HP 12A');
    expect(of('Panel Sol SX-590, 590 W')).toBe('Sol SX-590');
  });
  it('con varios, también si solo salen por su código de fábrica, ninguno', () => {
    expect(of('Tóner compatible con HP 78A (CE278A), 35A y 36A')).toBeNull();
    expect(of('Tóner compatible con HP 85A (CE285A, CB435A y CE278A)')).toBeNull();
    expect(of('Tóner compatible Canon NPG-32 / GPR-22')).toBeNull();
  });
  it('si nombra otro modelo que no está en el catálogo, es un accesorio o van varios, ninguno', () => {
    for (const name of ['Tóner HP 26A 26X', 'Tóner compatible HP 85A Canon 725', 'Tóner HP 12A/49A', 'Chip para tóner HP 85A', 'Polvo de recarga HP 85A', 'Impresora HP LaserJet P1102 tóner 85A',
      'Tambor compatible con HP 32A para tóner HP 26A', 'Tóner HP 85A x 2', 'Dongle wifi para Panel Sol SX-590, 590 W', 'Soporte Sol SX-590, 590 W']) expect(of(name), name).toBeNull();
  });
  it('sin marca, con otra medida, sin decirla, usado o por lotes, ninguno', () => {
    for (const name of ['Tóner 85A', 'Tóner HP 185A', 'Panel Sol SX-590, 450 W', 'Panel Sol SX-590', 'Tóner HP 26A reciclado, usado', 'Caja de 10 tóner HP 26A', 'Lámpara']) expect(of(name)).toBeNull();
  });
});
