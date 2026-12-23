import { findUnverifiedContacts, resumeHeaderSchema } from './resume-content.js';

const source = 'ANA PÉREZ FORCELLEDO\nDesarrolladora\nana.perez@mail.com · +57 300 123 4567\nlinkedin.com/in/anaperez';

const content = (header: Record<string, unknown> = {}) => ({
  header: resumeHeaderSchema.parse({
    name: 'Ana Pérez Forcelledo',
    title: 'Backend',
    email: 'ana.perez@mail.com',
    phone: '+573001234567',
    links: [{ label: 'LinkedIn', url: 'https://www.linkedin.com/in/anaperez/' }],
    ...header,
  }),
});

describe('datos de contacto del CV generado', () => {
  it('acepta los que están en el CV aunque cambien mayúsculas, acentos o formato', () => {
    expect(findUnverifiedContacts(content(), [source])).toEqual([]);
  });

  it('detecta un nombre truncado aunque sea un trozo del bueno', () => {
    expect(findUnverifiedContacts(content({ name: 'Ana Pérez Forcelled' }), [source])).toEqual(['name: Ana Pérez Forcelled']);
  });

  it('detecta correo, teléfono y enlaces que no salen del CV', () => {
    const bad = content({ email: 'perez@mail.com', phone: '300 999', links: [{ label: 'GitHub', url: 'github.com/ana' }] });
    expect(findUnverifiedContacts(bad, [source]).map((p) => p.split(':')[0])).toEqual(['email', 'phone', 'link']);
  });

  it('un enlace recortado no vale', () => {
    expect(findUnverifiedContacts(content({ links: [{ label: 'L', url: 'linkedin.com/in/ana' }] }), [source])).toHaveLength(1);
  });

  it('sin fuentes no se puede verificar nada', () => {
    expect(findUnverifiedContacts(content(), [])).toHaveLength(4);
  });

  it('rechaza enlaces que no sean web y campos desconocidos', () => {
    expect(() => content({ links: [{ label: 'x', url: 'javascript:alert(1)' }] })).toThrow();
    expect(() => content({ photo: 'x' })).toThrow();
  });
});
