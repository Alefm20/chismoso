import { comparableQty, parseAttributeSchema, validateAttributes } from './attribute-schema.js';

const ENERGIA = {
  type: 'object',
  'x-comparable': 'potencia_w',
  properties: {
    potencia_w: { type: 'number', minimum: 0 },
    capacidad_kwh: { type: 'number', minimum: 0 },
    tecnologia: { type: 'string', enum: ['mono', 'poli'] },
  },
};
const TONERS = {
  type: 'object',
  'x-comparable': 'paginas',
  required: ['paginas'],
  properties: {
    paginas: { type: 'integer', minimum: 0 },
    incluye_chip: { type: 'boolean' },
    compatibles: { type: 'array', items: { type: 'string' } },
  },
};

describe('esquema de atributos del mercado', () => {
  it('REQ-046: acepta los atributos que cumplen el JSON Schema del mercado', () => {
    const schema = parseAttributeSchema(ENERGIA);
    expect(validateAttributes(schema, { potencia_w: 550, tecnologia: 'mono' })).toEqual({
      ok: true,
      data: { potencia_w: 550, tecnologia: 'mono' },
    });
  });

  it('REQ-008: indica el campo que falla (tipo, mínimo, enum, clave desconocida)', () => {
    const schema = parseAttributeSchema(ENERGIA);
    const bad = validateAttributes(schema, { potencia_w: '550', tecnologia: 'otra', color: 'rojo' });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(Object.keys(bad.fieldErrors).sort()).toEqual(['color', 'potencia_w', 'tecnologia']);
    const negative = validateAttributes(schema, { potencia_w: -1 });
    expect(negative.ok).toBe(false);
    if (!negative.ok) expect(Object.keys(negative.fieldErrors)).toEqual(['potencia_w']);
  });

  it('los avisos por campo van en español y un texto con caracteres de control no se admite', () => {
    const schema = parseAttributeSchema({ type: 'object', properties: { potencia_w: { type: 'number' }, nota: { type: 'string' } } });
    const bad = validateAttributes(schema, { potencia_w: 'mucha', nota: 'a\u0000b' });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.fieldErrors.potencia_w[0]).toMatch(/se esperaba número/i);
    expect(bad.fieldErrors.nota).toEqual(['Sin caracteres de control']);
  });

  it('respeta required, integer, boolean y arrays', () => {
    const schema = parseAttributeSchema(TONERS);
    const missing = validateAttributes(schema, { incluye_chip: true });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(Object.keys(missing.fieldErrors)).toEqual(['paginas']);
    const decimal = validateAttributes(schema, { paginas: 1600.5 });
    expect(decimal.ok).toBe(false);
    expect(validateAttributes(schema, { paginas: 1600, incluye_chip: false, compatibles: ['CF230A'] }).ok).toBe(true);
  });

  it('rechaza un esquema mal formado o con x-comparable no numérico', () => {
    expect(() => parseAttributeSchema({ type: 'object', properties: { a: { type: 'fecha' } } })).toThrow();
    expect(() => parseAttributeSchema({ type: 'object', 'x-comparable': 'tecnologia', properties: { tecnologia: { type: 'string' } } })).toThrow(/x-comparable/);
    expect(() => parseAttributeSchema({ type: 'object', 'x-comparable': 'nada', properties: {} })).toThrow(/x-comparable/);
    expect(() => parseAttributeSchema({ type: 'object', required: ['nada'], properties: {} })).toThrow(/required/);
  });

  it('un esquema vacío ({}) no admite atributos', () => {
    const schema = parseAttributeSchema({});
    expect(validateAttributes(schema, {}).ok).toBe(true);
    expect(validateAttributes(schema, { x: 1 }).ok).toBe(false);
  });
});

describe('cantidad comparable', () => {
  it('criterio 1: potencia_w=550 da 550.0000 (string con 4 decimales, sin float)', () => {
    expect(comparableQty(parseAttributeSchema(ENERGIA), { potencia_w: 550 })).toBe('550.0000');
  });

  it('redondea a 4 decimales y es nula sin el atributo o sin x-comparable', () => {
    expect(comparableQty(parseAttributeSchema(ENERGIA), { potencia_w: 0.12345 })).toBe('0.1235');
    expect(comparableQty(parseAttributeSchema(ENERGIA), { capacidad_kwh: 5 })).toBeNull();
    expect(comparableQty(parseAttributeSchema({ type: 'object', properties: { a: { type: 'number' } } }), { a: 3 })).toBeNull();
  });

  it('las páginas del tóner son su medida comparable', () => {
    expect(comparableQty(parseAttributeSchema(TONERS), { paginas: 1600 })).toBe('1600.0000');
  });
});
