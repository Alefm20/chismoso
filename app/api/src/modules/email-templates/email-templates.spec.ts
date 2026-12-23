import {
  EMAIL_TEMPLATE_KEYS,
  emailTemplateHash,
  emailTemplateVersion,
  renderedEmailHash,
  RENDERER_VERSION,
  listEmailTemplates,
  renderEmail,
  safeHttpUrl,
} from './email-templates.js';
import { selectTemplate } from './select-template.js';

const input = {
  bodyText: ['Hola equipo,', 'Me interesa la vacante.\nUn saludo.'],
  signature: {
    fullName: 'Ana Pérez',
    targetRole: 'Ingeniera de software',
    phone: '+34 600 000 000',
    email: 'ana@example.com',
    linkedin: 'linkedin.com/in/ana',
    portfolio: 'https://ana.dev/',
  },
  attachmentName: 'CV_Ana_Perez_Acme_Ingeniero.pdf',
  unsubscribeLine: 'Si no deseas recibir más correos míos, responde con la palabra BAJA y no volveré a escribirte.',
  context: { label: 'Candidatura', jobTitle: 'Ingeniero de software', companyName: 'Acme', subject: 'Candidatura · Ingeniero de software' },
  lang: 'es' as const,
};

describe('renderEmail', () => {
  it.each(EMAIL_TEMPLATE_KEYS)('%s es determinista', (key) => {
    expect(renderEmail(key, input)).toEqual(renderEmail(key, input));
  });

  it.each(EMAIL_TEMPLATE_KEYS)('%s es email-safe: 600px, sin JS, sin recursos externos', (key) => {
    const { html } = renderEmail(key, input);
    expect(html).toContain('max-width:600px');
    expect(html).not.toMatch(/<script|<img|<link|<iframe|@import|url\(|\bon\w+\s*=/i);
    expect(html).not.toMatch(/\b(src)=/i);
    // Los únicos enlaces son los de la firma (http(s)/mailto).
    for (const m of html.matchAll(/href="([^"]+)"/g)) expect(m[1]).toMatch(/^(https?:|mailto:)/);
    expect(html).toContain('display:none');
    // Nada de la plantilla ni de la persona asoma en <title> o metas visibles al destinatario.
    expect(html).not.toContain(`${key}@${emailTemplateVersion(key)}`);
    expect(html).not.toContain('x-fw-template');
    expect(html).toContain('<title></title>');
  });

  it('las 5 plantillas se distinguen y tienen hash estable distinto', () => {
    const htmls = new Set(EMAIL_TEMPLATE_KEYS.map((k) => renderEmail(k, input).html));
    expect(htmls.size).toBe(5);
    const hashes = new Set(EMAIL_TEMPLATE_KEYS.map(emailTemplateHash));
    expect(hashes.size).toBe(5);
    expect(listEmailTemplates().filter((t) => t.isDefault).map((t) => t.key)).toEqual(['minimal']);
  });

  it('escapa HTML en todos los datos (inyección de script y comillas)', () => {
    const evil = '<script>alert(1)</script>"\'&';
    const { html } = renderEmail('tech', {
      bodyText: [evil],
      attachmentName: evil,
      unsubscribeLine: evil,
      context: { label: evil, jobTitle: evil, companyName: evil, subject: evil },
      signature: { fullName: evil, targetRole: evil, phone: evil, email: evil, linkedin: evil, portfolio: evil },
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&quot;');
    expect(html).toContain('&#39;');
  });

  it('no enlaza javascript:, data: ni esquemas raros; los muestra como texto', () => {
    const { html } = renderEmail('minimal', {
      bodyText: ['x'],
      signature: { fullName: 'A', linkedin: 'javascript:alert(1)', portfolio: 'data:text/html,hola', email: 'no es mail' },
    });
    expect(html).not.toMatch(/href="(javascript|data):/i);
    expect(html).not.toContain('href="mailto:no');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('x.com/a"onmouseover="y')).toBeNull();
    expect(safeHttpUrl('linkedin.com/in/ana')).toBe('https://linkedin.com/in/ana');
  });

  it('el texto plano es equivalente al contenido del HTML', () => {
    const { text } = renderEmail('executive', input);
    for (const s of ['Hola equipo,', 'Me interesa la vacante.\nUn saludo.', 'Adjunto: CV_Ana_Perez_Acme_Ingeniero.pdf', input.unsubscribeLine, 'Ana Pérez', 'Ingeniera de software', 'ana@example.com', '+34 600 000 000', 'linkedin.com/in/ana', 'ana.dev']) {
      expect(text).toContain(s);
    }
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it.each(EMAIL_TEMPLATE_KEYS)('%s omite lo que no hay (firma, adjunto, baja, oferta): sin placeholders', (key) => {
    const { html, text } = renderEmail(key, { bodyText: ['Hola'], signature: { fullName: 'Ana' } });
    expect(html).not.toMatch(/\[(TELÉFONO|LINKEDIN|PORTFOLIO)\]|Tel\.|Teléfono|LinkedIn|Adjunto|BAJA|PDF/);
    expect(html).toContain('Ana');
    expect(text).toBe('Hola\n\nAna\n');
  });

  it.each(EMAIL_TEMPLATE_KEYS)('%s: el aviso de BAJA va al pie pequeño, no en un párrafo del cuerpo, y cierra el texto plano', (key) => {
    const { html, text } = renderEmail(key, input);
    const line = input.unsubscribeLine;
    expect(html.split(line).length - 1).toBe(1);
    expect(html).toMatch(new RegExp(`font-size:11px[^>]*>${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}<`));
    expect(html).not.toMatch(new RegExp(`<p [^>]*>${line}`));
    expect(text.endsWith(`${line}\n`)).toBe(true);
  });

  it.each(EMAIL_TEMPLATE_KEYS)('%s: el adjunto sale con su diseño (nombre corto) y no como línea «Adjunto:» del cuerpo', (key) => {
    const { html } = renderEmail(key, input);
    expect(html).toContain('CV_Ana_Perez_Acme_Ingeniero.pdf');
    expect(html).not.toMatch(/<p [^>]*>[^<]*Adjunto/);
  });

  it.each(EMAIL_TEMPLATE_KEYS)('%s: tablas e inline, sin flex/grid', (key) => {
    const { html } = renderEmail(key, input);
    expect(html).not.toMatch(/display:\s*(flex|grid)|<svg|position:/i);
    expect(html).toContain('<table');
  });

  it('cada plantilla sigue su maqueta (colores, tipografías y bloques)', () => {
    const r = (k: (typeof EMAIL_TEMPLATE_KEYS)[number]) => renderEmail(k, input).html;
    expect(r('executive')).toMatch(/background-color:#1b2a4a[\s\S]*Georgia[\s\S]*background-color:#c9b27c/);
    expect(r('executive')).toContain('Candidatura · Ingeniero de software · Acme');
    expect(r('tech')).toContain('>AP<');
    expect(r('tech')).toContain('Courier New');
    expect(r('tech')).toContain('Portfolio / GitHub');
    expect(r('corporate')).toContain('border-bottom:4px solid #1d4f91');
    expect(r('corporate')).toMatch(/Asunto[\s\S]*Candidatura · Ingeniero de software[\s\S]*Empresa[\s\S]*Acme[\s\S]*Adjunto/);
    expect(r('creative')).toContain('Para el puesto de Ingeniero de software');
    expect(r('creative')).toMatch(/#b4441e[\s\S]*#e8a33d[\s\S]*#2f6f73/);
    expect(r('creative')).toContain('Trebuchet MS');
    expect(r('minimal')).toContain('letter-spacing:3px');
    expect(r('minimal')).toContain('Adjunto: CV_Ana_Perez_Acme_Ingeniero.pdf');
  });

  it('las versiones de las 5 son 2', () => {
    for (const k of EMAIL_TEMPLATE_KEYS) expect(emailTemplateVersion(k)).toBe(2);
  });
});

describe('snapshots y hashes', () => {
  it.each(EMAIL_TEMPLATE_KEYS)('%s: snapshot con datos fijos', (key) => {
    const { html, text } = renderEmail(key, input);
    expect(html).toMatchSnapshot('html');
    expect(text).toMatchSnapshot('text');
  });

  it('renderedEmailHash es determinista y sensible a cualquier cambio', () => {
    const a = renderEmail('tech', input);
    expect(renderedEmailHash(a.html, a.text)).toMatch(/^[0-9a-f]{64}$/);
    expect(renderedEmailHash(a.html, a.text)).toBe(renderedEmailHash(a.html, a.text));
    expect(renderedEmailHash(a.html + ' ', a.text)).not.toBe(renderedEmailHash(a.html, a.text));
    expect(renderedEmailHash(a.html, a.text + ' ')).not.toBe(renderedEmailHash(a.html, a.text));
    expect(RENDERER_VERSION).toBeGreaterThanOrEqual(1);
  });
});

describe('selectTemplate', () => {
  it.each([
    ['Director Financiero', undefined, undefined, 'executive'],
    ['Analista', 'Banco Norte', undefined, 'executive'],
    ['Consultor', undefined, 'Consultoría', 'executive'],
    ['Ingeniero de Software', undefined, undefined, 'tech'],
    ['Backend Dev', 'Startup X', undefined, 'tech'],
    ['Diseñador UX', undefined, undefined, 'creative'],
    ['Especialista Marketing', undefined, undefined, 'creative'],
    ['Auxiliar administrativo', undefined, undefined, 'corporate'],
    ['Camarero', undefined, undefined, 'minimal'],
  ])('%s / %s / %s -> %s', (jobTitle, companyName, sector, key) => {
    const r = selectTemplate({ jobTitle, companyName, sector });
    expect(r.key).toBe(key);
    expect(r.reason.length).toBeGreaterThan(5);
  });

  it('el puesto manda sobre la empresa', () => {
    expect(selectTemplate({ jobTitle: 'Diseñador', companyName: 'Banco Sur' }).key).toBe('creative');
  });
});
