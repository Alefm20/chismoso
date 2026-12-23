import { assignIds, resumeMasterSchema } from './resume-master.js';
import { composeVersion, expectedTexts, resumeVersionSchema, unbackedTerms } from './resume-version.js';

const master = assignIds(
  resumeMasterSchema.parse({
    header: { name: 'Ana Prueba', title: 'Desarrolladora backend', email: 'ana@mail.com' },
    sections: [
      { type: 'text', title: 'Perfil', paragraphs: ['Desarrolladora con experiencia en APIs.'] },
      {
        type: 'entries',
        title: 'Experiencia',
        entries: [
          { title: 'Backend', entity: 'Acme', period: '2022 - 2025', bullets: ['APIs con NestJS', 'Colas con Redis'] },
          { title: 'Soporte', entity: 'Beta', bullets: ['Incidencias'] },
        ],
      },
      { type: 'groups', title: 'Stack', placement: 'sidebar', groups: [{ label: 'Datos', items: ['PostgreSQL', 'MongoDB'] }] },
      { type: 'list', title: 'Idiomas', placement: 'sidebar', items: ['Inglés B2'] },
    ],
  }),
);
const [profile, work, stack] = master.sections;
if (profile.type !== 'text' || work.type !== 'entries' || stack.type !== 'groups') throw new Error('fixture');
const [backend, support] = work.entries;
const [data] = stack.groups;

const plan = { template: 'mi-diseno', approach: 'Backend', reason: 'La oferta pide APIs' };
const params = (extra: object = {}) => resumeVersionSchema.parse({ focus: 'backend', plan, ...extra });

describe('versión del CV desde el maestro', () => {
  it('sin selección es el maestro entero, sin diferencias', () => {
    const { content, differences } = composeVersion(master, params());
    expect(content).toEqual(master);
    expect(differences).toEqual({ removed: [], moved: [], rewritten: [] });
  });

  it('selecciona y ordena por id; lo no listado se omite y se informa lo quitado, movido y reescrito', () => {
    const { content, differences } = composeVersion(
      master,
      params({
        title: 'Ingeniera backend',
        sections: [
          { id: work.id, items: [{ id: support.id }, { id: backend.id, items: [backend.bullets[1].id] }] },
          { id: profile.id },
          { id: stack.id, items: [{ id: data.id, items: [data.items[1].id, data.items[0].id] }] },
        ],
        rewrite: { sectionId: profile.id, paragraphs: ['APIs y colas.'] },
      }),
    );
    expect(content.header).toEqual({ ...master.header, title: 'Ingeniera backend' });
    expect(content.sections.map((s) => s.title)).toEqual(['Experiencia', 'Perfil', 'Stack']);
    expect(content.sections[0]).toMatchObject({ entries: [{ id: support.id, bullets: support.bullets }, { id: backend.id, bullets: [backend.bullets[1]] }] });
    expect(differences.removed).toEqual([
      { section: 'Experiencia', text: 'Backend · Acme: APIs con NestJS' },
      { section: 'Idiomas', text: 'Sección completa' },
    ]);
    expect(differences.moved).toEqual([
      { section: 'Secciones', text: expect.stringMatching(/^(Perfil|Experiencia)$/) },
      { section: 'Experiencia', text: expect.stringMatching(/Soporte|Backend/) },
      { section: 'Stack', text: expect.stringMatching(/PostgreSQL|MongoDB/) },
    ]);
    expect(differences.rewritten).toEqual([
      { section: 'Cargo', before: 'Desarrolladora backend', after: 'Ingeniera backend' },
      { section: 'Perfil', before: 'Desarrolladora con experiencia en APIs.', after: 'APIs y colas.' },
    ]);
    expect(expectedTexts(content)).toEqual(expect.arrayContaining(['Ana Prueba', 'ana@mail.com', 'Beta', 'APIs y colas.', 'MongoDB']));
    expect(expectedTexts(content)).not.toContain('Inglés B2');
  });

  it('al quitar una entrada o un grupo enteros dice qué se va con ellos', () => {
    const { differences } = composeVersion(
      master,
      params({ sections: [{ id: profile.id }, { id: work.id, items: [{ id: support.id }] }, { id: stack.id, items: [{ id: data.id, items: [data.items[0].id] }] }] }),
    );
    expect(differences.removed).toEqual([
      { section: 'Experiencia', text: 'Backend · Acme (2022 - 2025): APIs con NestJS | Colas con Redis' },
      { section: 'Stack', text: 'Datos: MongoDB' },
      { section: 'Idiomas', text: 'Sección completa' },
    ]);
    const two = assignIds(
      resumeMasterSchema.parse({
        header: master.header,
        sections: [{ type: 'groups', title: 'Stack', groups: [{ label: 'Datos', items: ['PostgreSQL', 'MongoDB'] }, { label: 'Nube', items: ['AWS'] }] }],
      }),
    );
    const [section] = two.sections;
    if (section.type !== 'groups') throw new Error('fixture');
    const dropped = composeVersion(two, params({ sections: [{ id: section.id, items: [{ id: section.groups[1].id }] }] }));
    expect(dropped.differences.removed).toEqual([{ section: 'Stack', text: 'Datos: PostgreSQL | MongoDB' }]);
  });

  it.each([
    ['un id de sección desconocido', { sections: [{ id: '00000000-0000-4000-8000-000000000000' }] }],
    ['un elemento de otra sección', { sections: [{ id: profile.id, items: [{ id: backend.id }] }] }],
    ['una sección repetida', { sections: [{ id: profile.id }, { id: profile.id }] }],
    ['reescribir algo que no es texto', { rewrite: { sectionId: work.id, paragraphs: ['x'] } }],
    ['reescribir una sección omitida', { sections: [{ id: work.id }], rewrite: { sectionId: profile.id, paragraphs: ['x'] } }],
    ['elegir y reescribir los mismos párrafos', { sections: [{ id: profile.id, items: [{ id: profile.paragraphs[0].id }] }], rewrite: { sectionId: profile.id, paragraphs: ['x'] } }],
    ['un grupo sin elementos', { sections: [{ id: stack.id, items: [{ id: data.id, items: [] }] }] }],
  ])('rechaza %s', (_, extra) => {
    expect(() => composeVersion(master, params(extra))).toThrow();
  });

  it('el modelo no puede mandar otro texto del CV', () => {
    expect(() => params({ content: {} })).toThrow();
    expect(() => params({ header: { name: 'Otra' } })).toThrow();
    expect(() => params({ sections: [{ id: profile.id, title: 'Otro' }] })).toThrow();
  });

  it('marca los términos nuevos sin respaldo en el maestro ni en los hechos', () => {
    const terms = unbackedTerms(
      ['Ingeniera backend', 'Desarrolladora con experiencia en integraciones de pagos con Stripe, NestJS, Kafka y API.'],
      master,
      ['Integraciones de pagos en producción'],
    );
    expect(terms).toEqual(['Ingeniera', 'Stripe', 'Kafka']);
  });
});
