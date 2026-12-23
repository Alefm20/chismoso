import { assignIds, compareWithSource, resumeMasterSchema } from './resume-master.js';

const source = [
  'ANA PEREZ',
  'Desarrolladora backend',
  'ana@mail.com',
  'O B J E T I V O   P R O F E S I O N A L',
  'Busco un equipo AI-',
  'first donde aportar.',
  'Capacidades profesionales',
  '• Comunicación clara',
  '• Liderazgo técnico',
  'Skills',
  'Lenguajes: TypeScript, JavaScript',
  'Experiencia',
  'Backend · Acme · 2022 - 2025',
  '- APIs con NestJS',
].join('\n');

const master = () => ({
  header: { name: 'Ana Pérez', title: 'Desarrolladora backend', email: 'ana@mail.com' },
  sections: [
    { type: 'text', title: 'Objetivo profesional', paragraphs: ['Busco un equipo AI-first donde aportar.'] },
    { type: 'list', title: 'Capacidades profesionales', items: ['Comunicacion clara', 'Liderazgo técnico'] },
    { type: 'groups', title: 'Skills', placement: 'sidebar', groups: [{ label: 'Lenguajes', items: ['TypeScript', 'JavaScript'] }] },
    { type: 'entries', title: 'Experiencia', entries: [{ title: 'Backend', entity: 'Acme', period: '2022 - 2025', bullets: ['APIs con NestJS'] }] },
  ],
});
const parse = (value: unknown = master()) => resumeMasterSchema.parse(value);

describe('esquema del CV maestro', () => {
  it('conserva el orden y los títulos libres, con main por defecto', () => {
    const m = parse();
    expect(m.sections.map((s) => [s.title, s.placement])).toEqual([
      ['Objetivo profesional', 'main'],
      ['Capacidades profesionales', 'main'],
      ['Skills', 'sidebar'],
      ['Experiencia', 'main'],
    ]);
  });

  it('no admite ids puestos por el modelo ni tipos desconocidos', () => {
    const withId = master();
    Object.assign(withId.sections[0], { id: 'x' });
    expect(resumeMasterSchema.safeParse(withId).success).toBe(false);
    expect(resumeMasterSchema.safeParse({ ...master(), sections: [{ type: 'html', title: 'x' }] }).success).toBe(false);
  });
});

describe('ids del servidor', () => {
  const ids = (m: ReturnType<typeof assignIds>) => JSON.stringify(m).match(/"id":"[^"]+"/g) ?? [];

  it('cada sección y elemento recibe un id único', () => {
    const all = ids(assignIds(parse()));
    // 4 secciones, 1 párrafo, 2 viñetas, 1 grupo, 2 skills, 1 entrada, 1 viñeta.
    expect(all).toHaveLength(12);
    expect(new Set(all).size).toBe(12);
  });

  it('al sustituir el maestro, lo que no cambia conserva su id', () => {
    const first = assignIds(parse());
    const next = master();
    (next.sections[1] as { items: string[] }).items.push('Mentoría');
    const second = assignIds(parse(next), first);
    expect(ids(second)).toEqual(expect.arrayContaining(ids(first)));
    expect(ids(second)).toHaveLength(13);
  });
});

describe('control contra el CV de origen', () => {
  it('no marca diferencias por mayúsculas, acentos, cortes de línea ni letras separadas', () => {
    expect(compareWithSource(parse(), source)).toEqual({ missing: [], added: [] });
  });

  it('lista las líneas del original que se perdieron', () => {
    const m = master();
    m.sections.splice(1, 1);
    expect(compareWithSource(parse(m), source).missing).toEqual(['Capacidades profesionales', '• Comunicación clara', '• Liderazgo técnico']);
  });

  it('detecta un elemento perdido aunque sea parte de otro («Java» no es «JavaScript»)', () => {
    const m = master();
    (m.sections[2] as { groups: { items: string[] }[] }).groups[0].items = ['TypeScript', 'Java'];
    const review = compareWithSource(parse(m), source);
    expect(review.added).toEqual(['Java']);
    expect(review.missing).toEqual(['Lenguajes: TypeScript, JavaScript']);
  });

  it('lista los textos del maestro que no salen del original', () => {
    const m = master();
    (m.sections[3] as { entries: { bullets: string[] }[] }).entries[0].bullets.push('Reduje la latencia un 40 %');
    expect(compareWithSource(parse(m), source)).toEqual({ missing: [], added: ['Reduje la latencia un 40 %'] });
  });
});

describe('cada texto del maestro cubre una sola aparición del original', () => {
  const header = { name: 'Ana Perez', title: 'Desarrolladora backend', email: 'ana@mail.com' };
  const review = (sections: unknown[], lines: string[], head: object = {}) =>
    compareWithSource(parse({ header: { ...header, ...head }, sections }), ['Ana Perez', 'Desarrolladora backend', 'ana@mail.com', ...lines].join('\n'));
  const jobs = (...entries: [string, string[]][]) => ({
    type: 'entries',
    title: 'Experiencia',
    entries: entries.map(([title, bullets]) => ({ title, bullets })),
  });

  it('una viñeta repetida en dos empleos y conservada en uno se marca', () => {
    const lines = ['Experiencia', 'Acme', 'Revisiones de codigo', 'Globex', 'Revisiones de codigo'];
    expect(review([jobs(['Acme', ['Revisiones de codigo']], ['Globex', []])], lines).missing).toEqual(['Revisiones de codigo']);
    expect(review([jobs(['Acme', ['Revisiones de codigo']], ['Globex', ['Revisiones de codigo']])], lines)).toEqual({ missing: [], added: [] });
  });

  it('el título de cabecera no tapa una línea igual del cuerpo', () => {
    const lines = ['Experiencia', 'Desarrolladora backend', 'Acme'];
    expect(review([jobs(['Acme', []])], lines).missing).toEqual(['Desarrolladora backend']);
  });

  it('el orden de las secciones no cambia el resultado', () => {
    const lines = ['Skills', 'Java', 'Notas', 'Java avanzado'];
    const a = { type: 'list', title: 'Skills', items: ['Java'] };
    const b = { type: 'list', title: 'Notas', items: ['Java avanzado'] };
    expect(review([a, b], lines)).toEqual({ missing: [], added: [] });
    expect(review([b, a], lines)).toEqual({ missing: [], added: [] });
  });

  const github = { links: [{ label: 'GitHub', url: 'github.com/ana' }] };

  it('la etiqueta de un enlace no tapa una skill con el mismo nombre', () => {
    const lines = ['github.com/ana', 'Skills', 'GitHub', 'Docker'];
    expect(review([{ type: 'list', title: 'Skills', items: ['Docker'] }], lines, github).missing).toEqual(['GitHub']);
  });

  it('la etiqueta junto a su enlace queda cubierta', () => {
    const skills = [{ type: 'list', title: 'Skills', items: ['Docker'] }];
    expect(review(skills, ['GitHub: github.com/ana', 'Skills', 'Docker'], github).missing).toEqual([]);
    expect(review(skills, ['GitHub', 'github.com/ana', 'Skills', 'Docker'], github).missing).toEqual([]);
  });

  it('una etiqueta de enlace inventada sale en added', () => {
    const lines = ['github.com/ana', 'Skills', 'Docker'];
    const head = { links: [{ label: 'Premio Nacional', url: 'github.com/ana' }] };
    expect(review([{ type: 'list', title: 'Skills', items: ['Docker'] }], lines, head).added).toEqual(['Premio Nacional']);
  });

  const bullet = (text: string) => [{ type: 'list', title: 'Logros', items: [text] }];

  it.each([
    ['2,5 años de experiencia', '25 años de experiencia'],
    ['Coste -40% anual', 'Coste 40 anual'],
    ['Coste -40% anual', 'Coste 40% anual'],
    ['Mejora del 40% anual', 'Mejora del 40 anual'],
    ['Equipo de 25-30 personas', 'Equipo de 2530 personas'],
    ['Variacion +5 puntos', 'Variacion -5 puntos'],
  ])('una cifra alterada se marca: «%s» -> «%s»', (original, changed) => {
    const result = review(bullet(changed), ['Logros', original]);
    expect(result.added).toEqual([changed]);
    expect(result.missing).toEqual([original]);
  });

  it.each([
    ['Mejora del 40 % entre 2022–2025', 'Mejora del 40% entre 2022 - 2025'],
    ['- 3 proyectos en 2022.', '3 proyectos en 2022'],
  ])('el formato de las cifras no cuenta: «%s»', (original, copied) => {
    expect(review(bullet(copied), ['Logros', original])).toEqual({ missing: [], added: [] });
  });

  it('el teléfono admite otros separadores', () => {
    const result = review(bullet('Docker'), ['+57 300-123.45 67', 'Logros', 'Docker'], { phone: '+57 300 123 4567' });
    expect(result.missing).toEqual([]);
  });
});
