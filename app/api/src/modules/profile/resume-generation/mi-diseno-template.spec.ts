import { renderMiDisenoHtml } from './mi-diseno-template.js';
import { assignIds, resumeMasterSchema } from './resume-master.js';

const master = assignIds(
  resumeMasterSchema.parse({
    header: { name: 'Ana <b>Ficticia</b>', title: 'Desarrolladora', email: 'ana@ejemplo.test', phone: '+34 600 000 000', links: [{ label: 'Web', url: 'https://ejemplo.test' }] },
    sections: [
      { type: 'text', title: 'Perfil', paragraphs: ['Párrafo <script>x()</script>'] },
      { type: 'groups', title: 'Skills', placement: 'sidebar', groups: [{ label: 'Grupo & uno', items: ['"Elemento"'] }] },
      { type: 'list', title: 'Capacidades', items: ['Primera'] },
      { type: 'list', title: 'Idiomas', placement: 'sidebar', items: ['Inglés'] },
      { type: 'entries', title: 'Experiencia', entries: [{ title: 'Puesto', entity: 'Empresa', period: '2020', bullets: ['Hecho'] }] },
    ],
  }),
);
const titles = (html: string) => [...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => m[1]);
const column = (html: string, tag: 'aside' | 'main') => html.slice(html.indexOf(`<${tag}`), html.indexOf(`</${tag}>`));

describe('plantilla mi-diseno', () => {
  const html = renderMiDisenoHtml(master);

  it('respeta columna y orden de cada sección, con CONTACTO primero en la barra lateral', () => {
    expect(titles(column(html, 'aside'))).toEqual(['Contacto', 'Skills', 'Idiomas']);
    expect(titles(column(html, 'main'))).toEqual(['Perfil', 'Capacidades', 'Experiencia']);
    for (const value of ['ana@ejemplo.test', '+34 600 000 000', 'ejemplo.test']) expect(column(html, 'aside')).toContain(value);
    for (const value of ['Puesto', 'Empresa', '2020', 'Hecho']) expect(column(html, 'main')).toContain(value);
  });

  it('escapa todo el texto y solo permite estilos inline e imágenes y fuentes data:', () => {
    expect(html).toContain("content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\"");
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b>');
    expect(html).toContain('Grupo &amp; uno');
    expect(html).toContain('&quot;Elemento&quot;');
    expect(html).not.toMatch(/url\((?!data:)/);
  });

  it('incrusta Lato y League Spartan en base64', () => {
    expect(html).toMatch(/font-family:'Lato';[^}]*url\(data:font\/woff2;base64,/);
    expect(html).toMatch(/font-family:'League Spartan';[^}]*url\(data:font\/woff2;base64,/);
  });

  it('incluye la foto como data: y sin foto omite el círculo', () => {
    expect(html).not.toContain('data-part="photo"');
    const withPhoto = renderMiDisenoHtml(master, { mime: 'image/png', data: Buffer.from('foto') });
    expect(withPhoto).toContain(`data-part="photo"`);
    expect(withPhoto).toContain(`src="data:image/png;base64,${Buffer.from('foto').toString('base64')}"`);
  });
});
