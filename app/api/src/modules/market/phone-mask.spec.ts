import { maskPhones } from './phone-mask.js';

const T = '[teléfono]';

describe('maskPhones: teléfonos', () => {
  it.each([
    ['Panel 550W 53000246', `Panel 550W ${T}`],
    ['Panel 5300 0246', `Panel ${T}`],
    ['Panel 5-300-0246 nuevo', `Panel ${T} nuevo`],
    ['53.00.02.46', T],
    ['63000246', T],
    ['+53 5300 0246', T],
    ['(+53) 53000246', T],
    ['0053 5300-0246', T],
    ['5353000246', T],
    ['53 5300 0246', T],
    ['Fijo 7 830 0246', `Fijo ${T}`],
    ['7830-0246', T],
    ['(7) 8300246', T],
    ['07 8300246', T],
    ['32 290246', T],
    ['24-300246', T],
    ['53000246/53000247', `${T}/${T}`],
    ['53000246 53000247', `${T} ${T}`],
    ['25 paneles, 12 53 00 02 46', `25 paneles, 12 ${T}`],
    ['*53000246*', `*${T}*`],
    ['Juan53000246', `Juan${T}`],
    ['Llamar al 53000246, precio 120 USD', `Llamar al ${T}, precio 120 USD`],
    ['53000246 USD 100', `${T} USD 100`],
    ['5300 0246 USD 100', `${T} USD 100`],
    ['5312 3456 a toda hora', `${T} a toda hora`],
    ['Ref. 51645 llamar 53000246', `Ref. 51645 llamar ${T}`],
    ['+1 305 555 0100', T],
    ['al53000246', `al${T}`],
    ['78300246 USD 100', `${T} USD 100`],
    ['24 300246 A toda hora', `${T} A toda hora`],
  ])('«%s»', (text, expected) => expect(maskPhones(text)).toBe(expected));

  it('cifras con emoji, de ancho completo, en negrita o con caracteres invisibles', () => {
    const keycaps = Array.from('53000246').map((d) => `${d}\uFE0F\u20E3`).join('');
    expect(maskPhones(`WhatsApp ${keycaps} ya`)).toBe(`WhatsApp ${T} ya`);
    expect(maskPhones('５３０００２４６')).toBe(T);
    expect(maskPhones(Array.from('53000246').map((d) => String.fromCodePoint(0x1d7ce + Number(d))).join(''))).toBe(T);
    expect(maskPhones('5300\u200b0246')).toBe(T);
  });

  it.each([
    ['tel 8300246', `tel ${T}`],
    ['Telf: 830-0246', `Telf: ${T}`],
    ['cel53000246', `cel${T}`],
    ['WhatsApp: 290246', `WhatsApp: ${T}`],
    ['móvil 5300 0000', `móvil ${T}`],
    ['llamar 5000-6000', `llamar ${T}`],
    ['51000000 (whatsapp)', `${T} (whatsapp)`],
  ])('una palabra de contacto decide: «%s»', (text, expected) => expect(maskPhones(text)).toBe(expected));

  it('repetirla no cambia nada, ni toma por teléfono la cifra que sigue a la marca', () => {
    const once = maskPhones('Llamar 53000246 120000 CUP');
    expect(once).toBe(`Llamar ${T} 120000 CUP`);
    expect(maskPhones(once)).toBe(once);
    expect(maskPhones(`${T} 830024`)).toBe(`${T} 830024`);
  });
});

describe('maskPhones: lo que no es un teléfono se queda igual', () => {
  it.each([
    'Tóner TN-1060', 'HP CF283A', 'LONGi LR5-72HPH-550M', '5000 W', '5000W 48V', 'Inversor 5000-6000 W', '6000 5000 W', '5000 - 6000',
    '5.000 - 6.000 USD', '25.000.000 CUP', '25 000 000', '52000000 CUP', '53 123 456 CUP', '531234.56', '1200 1500', '1.250.000 CUP',
    '2026-12-23', '23-12-2026', '31.12.2026', '2025-2026', '2279-1134-35 mm', '2279x1134x35', '220-240 V', '100 200 300',
    'SKU 53000246', 'Ref: 53000246', 'modelo 24300246', 'AB-53000246', 'CF53000246', '53000246A', 'Código 7830-0246',
    '8412345678901', 'S/N 5300024612', '12345678', '98765432', 'Panel 144 celdas 210000 horas', 'Batería 280 Ah 6000 ciclos',
  ])('«%s»', (text) => expect(maskPhones(text)).toBe(text));

  it('un campo que ya es una referencia solo pierde lo que lleva el prefijo del país', () => {
    expect(maskPhones('53000246', 'reference')).toBe('53000246');
    expect(maskPhones('+5353000246', 'reference')).toBe(T);
  });
});

describe('maskPhones: enlaces', () => {
  it.each([
    'https://wa.me/5353000246', 'http://www.wa.me/53000246?text=hola', 'wa.me/message/ABC', 'https://api.whatsapp.com/send?phone=5353000246',
    'https://chat.whatsapp.com/ABC', 'whatsapp://send?phone=5353000246', 'https://t.me/+5353000246', 't.me/5353000246', 'tel:+5353000246', 'tel:53000246',
    'https://tienda.example/contacto?tel=53000246', 'https://tienda.example/ir?u=https%3A%2F%2Fwa.me%2F5353000246',
  ])('de contacto: «%s»', (url) => {
    const masked = maskPhones(`Escribe a ${url} hoy`);
    expect(masked).toContain(T);
    expect(masked).not.toContain('53000246');
    expect(maskPhones(url)).not.toBe(url);
  });

  it.each(['https://tienda.example/panel-53000246.html', 'https://tienda.example/p/24300246?color=1', 'https://t.me/tienda_demo', 'www.tienda.example/53000246'])('normal: «%s»', (url) => {
    expect(maskPhones(`Ver ${url} y más`)).toBe(`Ver ${url} y más`);
  });
});

it('un texto largo y hostil no ocupa el proceso', () => {
  const started = process.cpuUsage();
  for (const s of ['5 '.repeat(50_000), '5-'.repeat(50_000), '53'.repeat(50_000), 'a'.repeat(100_000), 'https://'.repeat(15_000), '+'.repeat(100_000), 'tel '.repeat(25_000), '5\u200b\u200b\u200b'.repeat(25_000)]) maskPhones(s);
  expect(process.cpuUsage(started).user / 1000).toBeLessThan(2000);
});
