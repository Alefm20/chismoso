import { createMasterMatcher, equivalenceIssues, textMeasures, type MasterForMatch, type OfferForMatch } from './match-suggester.js';

const master = (id: string, brand: string, model: string, attributes: object = {}, extra: Partial<MasterForMatch> = {}): MasterForMatch => ({ id, brand, model, aliases: [], attributes, market: 'energia', ...extra });
const longi = master('longi-550', 'LONGi', 'Hi-MO 5 550 W', { potencia_w: 550 }, { aliases: ['LR5-72HPH'] });
const longi450 = master('longi-450', 'LONGi', 'Hi-MO 4 450 W', { potencia_w: 450 }, { aliases: ['LR4-72HPH'] });
const canadian = master('cs', 'Canadian Solar', 'CS6W-550MS', { potencia_w: 550 });
const hp85 = master('hp-85a', 'HP', '85A', { paginas: 1600 }, { aliases: ['CE285A'], market: 'toners' });
const hp83 = master('hp-83a', 'HP', '83A', { paginas: 1500 }, { market: 'toners' });
const all = [longi450, canadian, longi, hp85, hp83];
const offer = (title: string, extra: Partial<OfferForMatch> = {}): OfferForMatch => ({ title, brand: null, sku: null, condition: null, market: null, ...extra });
const suggest = (o: string | OfferForMatch, masters = all) => createMasterMatcher(masters)(typeof o === 'string' ? offer(o) : o);

describe('sugerencias', () => {
  it('«LONGi LR5-72HPH-550M» sugiere el LONGi de 550 W, explica por qué y no propone el de 450 W', () => {
    const list = suggest('LONGi LR5-72HPH-550M, 550 W monofacial');
    expect(list.map((s) => s.masterProductId)).toEqual(['longi-550']);
    expect(list[0]).toMatchObject({ method: 'ATRIBUTOS', confidence: 0.8 });
    expect(list[0].reasons).toEqual([expect.stringMatching(/marca LONGi/), expect.stringMatching(/LR5-72HPH/), expect.stringMatching(/550 W/)]);
  });

  it('marca y modelo exactos: 0.97, se escriba como se escriba', () => {
    for (const title of ['Canadian Solar CS6W-550MS, 550 W monofacial', 'canadian solar cs6w 550ms', 'Panel CS6W550MS Canadian Solar']) {
      expect(suggest(title)[0]).toMatchObject({ masterProductId: 'cs', method: 'EXACTO', confidence: 0.97 });
    }
    // La marca y el modelo pueden venir en sus propios campos.
    expect(suggest(offer('Tóner para láser', { brand: 'HP', sku: '85A' }))[0]).toMatchObject({ masterProductId: 'hp-85a', method: 'EXACTO' });
  });

  it('una medida distinta no se sugiere aunque el nombre sea casi igual', () => {
    expect(suggest('LONGi Hi-MO 5 450 W', [longi])).toEqual([]);
    expect(suggest('LONGi LR5-72HPH 5 kW', [longi])).toEqual([]);
    expect(suggest('HP 85A 700 páginas')).toEqual([]);
    expect(suggest('Canadian Solar CS6W-550MS 0,55 kW')[0].masterProductId).toBe('cs');
  });

  it('otro mercado u otra condición tampoco; en el mismo mercado, sí', () => {
    expect(suggest(offer('HP 85A', { market: 'energia' }))).toEqual([]);
    expect(suggest(offer('HP 85A', { market: 'toners' }))).toHaveLength(1);
    for (const condition of ['Usado', 'de segunda mano', 'reparado', 'recargado', 'para piezas']) expect(suggest(offer('HP 85A', { condition })), condition).toEqual([]);
    expect(suggest('HP 85A de uso')).toEqual([]);
    for (const condition of ['Nuevo, sin uso', 'no usado', 'nunca usado', '1 unidad']) expect(suggest(offer('HP 85A', { condition })), condition).toHaveLength(1);
  });

  it('el código entero, no un trozo: 85A no es 185A, y un código más largo no es exacto', () => {
    expect(suggest('HP 185A')).toEqual([]);
    const sx = master('sx', 'Demo', 'SX-550', { potencia_w: 550 });
    const pro = master('sx-pro', 'Demo', 'SX-550 PRO', { potencia_w: 550 });
    expect(suggest('Demo SX-550-PRO', [sx])[0]).toMatchObject({ method: 'ATRIBUTOS', warnings: [expect.stringMatching(/código/), expect.stringMatching(/no dice la medida/)] });
    const [first, second] = suggest('Demo SX-550 PRO 550 W', [sx, pro]);
    expect(first).toMatchObject({ masterProductId: 'sx-pro', method: 'EXACTO' });
    expect(second).toMatchObject({ masterProductId: 'sx', method: 'ATRIBUTOS' });
  });

  it('avisa de lo que una persona debe mirar', () => {
    expect(suggest('HP 85A')[0].warnings).toEqual([expect.stringMatching(/no dice.*páginas/i)]);
    expect(suggest(offer('HP 85A 1600 páginas', { condition: 'caja de 10 unidades' }))[0].warnings).toEqual([expect.stringMatching(/varias unidades/)]);
    expect(suggest(offer('HP 85A 1600 páginas', { condition: '1 unidad' }))[0].warnings).toEqual([]);
    expect(suggest('HP 85A y 83A').map((s) => s.masterProductId).sort()).toEqual(['hp-83a', 'hp-85a']);
    expect(suggest('Tóner 85A 1600 páginas')[0]).toMatchObject({ method: 'ATRIBUTOS', warnings: [expect.stringMatching(/marca/)] });
  });

  it('sin marca, modelo ni alias no sugiere; solo la marca con la misma medida, con poca confianza', () => {
    expect(suggest('Batería de litio 5 kWh')).toEqual([]);
    expect(suggest('Panel LONGi')).toEqual([]);
    const [s] = suggest('Panel LONGi 550 W');
    expect(s).toMatchObject({ masterProductId: 'longi-550' });
    expect(s.confidence).toBeLessThan(0.5);
  });

  it('5.000 ofertas contra 5.000 productos en poco tiempo', () => {
    const masters = Array.from({ length: 5000 }, (_, i) => master(`m${i}`, `Marca ${i % 40}`, `MX-${i}`, { potencia_w: 300 + (i % 60) * 10 }, { aliases: [`AL-${i}-X`] }));
    const cpu = process.cpuUsage();
    const match = createMasterMatcher(masters);
    let found = 0;
    for (let i = 0; i < 5000; i++) found += match(offer(`Panel Marca ${i % 40} MX-${i} de ${300 + (i % 60) * 10} W monofacial`))[0]?.masterProductId === `m${i}` ? 1 : 0;
    expect(found).toBe(5000);
    expect(process.cpuUsage(cpu).user / 1000).toBeLessThan(5000);
  });
});

describe('equivalencia', () => {
  it('lee las medidas en una misma unidad', () => {
    expect(textMeasures('LONGi 550 W')).toMatchObject({ W: [550] });
    expect(textMeasures('Felicity 5,5 kW 48V 100Ah')).toMatchObject({ W: [5500], V: [48] });
    expect(textMeasures('Batería 5.12kWh')).toMatchObject({ kWh: [5.12] });
    expect(textMeasures('Batería 5.12kWh').W).toBeUndefined();
    expect(textMeasures('Cable 6 mm² rollo 100 m')).toMatchObject({ mm2: [6], m: [100] });
    expect(textMeasures('Tóner 1600 págs')).toMatchObject({ páginas: [1600] });
    // Miles o decimales: cualquiera de las dos lecturas puede ser la buena.
    expect(textMeasures('Inversor 1.500 W').W).toEqual([1.5, 1500]);
  });

  it('dice en qué no coinciden; el voltaje nominal admite un 10 %', () => {
    const battery = master('b', 'Demo', 'B5', { capacidad_kwh: 5.12, voltaje_v: 51.2 });
    expect(equivalenceIssues(offer('Demo B5 48V 5,12 kWh'), battery)).toEqual([]);
    expect(equivalenceIssues(offer('Demo B5 24V 5 kWh', { condition: 'usada', market: 'toners' }), battery)).toEqual([
      expect.stringMatching(/mercado/), expect.stringMatching(/usad/i), expect.stringMatching(/5 kWh.*5.12 kWh/), expect.stringMatching(/24 V.*51.2 V/),
    ]);
  });
});
