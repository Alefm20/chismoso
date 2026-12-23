import { personalProfileSchema, personalView, prefillPersonal, renderPersonalPreview, signatureFromPersonal } from './personal-profile.js';

describe('personalProfileSchema', () => {
  it('normaliza vacíos a null y recorta', () => {
    const r = personalProfileSchema.parse({ fullName: '  Ana Pérez ', email: '', phone: '   ' });
    expect(r.fullName).toBe('Ana Pérez');
    expect(r.email).toBeNull();
    expect(r.phone).toBeNull();
    expect(r.linkedinUrl).toBeNull();
  });

  it('rechaza correo inválido', () => {
    const r = personalProfileSchema.safeParse({ email: 'no-es-correo' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(['email']);
  });

  it('rechaza URLs que no son http/https y normaliza las válidas', () => {
    expect(personalProfileSchema.safeParse({ githubUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(personalProfileSchema.safeParse({ portfolioUrl: 'ftp://x.com' }).success).toBe(false);
    expect(personalProfileSchema.parse({ linkedinUrl: 'linkedin.com/in/ana' }).linkedinUrl).toBe('https://linkedin.com/in/ana');
  });

  it('acota longitudes', () => {
    expect(personalProfileSchema.safeParse({ fullName: 'a'.repeat(121) }).success).toBe(false);
    expect(personalProfileSchema.safeParse({ websiteUrl: `https://x.com/${'a'.repeat(500)}` }).success).toBe(false);
  });

  it('rechaza campos desconocidos', () => {
    expect(personalProfileSchema.safeParse({ foo: 'bar' }).success).toBe(false);
  });
});

describe('prefillPersonal', () => {
  const header = {
    name: 'Ana Pérez',
    title: 'Desarrolladora full-stack',
    email: 'ana@cv.dev',
    phone: '+34 600',
    links: [
      { label: 'LinkedIn', url: 'https://linkedin.com/in/ana' },
      { label: 'GitHub', url: 'https://github.com/ana' },
      { label: 'Portfolio', url: 'https://ana.dev' },
      { label: 'Calendly', url: 'https://calendly.com/ana' },
    ],
  };

  it('mapea la cabecera del CV a los campos', () => {
    expect(prefillPersonal(header, null)).toEqual({
      fullName: 'Ana Pérez',
      headline: 'Desarrolladora full-stack',
      email: 'ana@cv.dev',
      phone: '+34 600',
      location: null,
      portfolioUrl: 'https://ana.dev/',
      linkedinUrl: 'https://linkedin.com/in/ana',
      githubUrl: 'https://github.com/ana',
      websiteUrl: null,
      bookingUrl: 'https://calendly.com/ana',
      source: { resumeMaster: true, preferences: false },
    });
  });

  it('completa teléfono y correo desde preferencias si faltan', () => {
    const r = prefillPersonal({ name: 'Ana' }, { phone: '+34 700', email: 'ana@pref.dev' });
    expect(r.phone).toBe('+34 700');
    expect(r.email).toBe('ana@pref.dev');
    expect(r.source).toEqual({ resumeMaster: true, preferences: true });
    // La cabecera manda si los trae.
    expect(prefillPersonal(header, { phone: '+34 700', email: 'x@y.z' }).phone).toBe('+34 600');
  });

  it('descarta enlaces no http(s) y sin cabecera devuelve nulos salvo preferencias', () => {
    expect(prefillPersonal({ name: 'A', links: [{ label: 'web', url: 'javascript:x' }] }, null).portfolioUrl).toBeNull();
    const r = prefillPersonal(null, { phone: '1' });
    expect(r.fullName).toBeNull();
    expect(r.phone).toBe('1');
    expect(r.source).toEqual({ resumeMaster: false, preferences: true });
    expect(prefillPersonal(null, null).source).toEqual({ resumeMaster: false, preferences: false });
  });
});

describe('renderPersonalPreview', () => {
  it('renderiza la firma con la plantilla por defecto', () => {
    const out = renderPersonalPreview({ ...personalProfileSchema.parse({ fullName: 'Ana Pérez', headline: 'Dev', linkedinUrl: 'https://linkedin.com/in/ana' }) });
    expect(out.html).toContain('Ana Pérez');
    expect(out.html).toContain('linkedin.com/in/ana');
    expect(out.text).toContain('Ana Pérez');
  });

  it('sin nombre la vista previa usa un marcador; la firma real no existe', () => {
    expect(renderPersonalPreview(personalProfileSchema.parse({})).html).toContain('Tu nombre');
    expect(signatureFromPersonal(personalProfileSchema.parse({}))).toBeNull();
  });
});

describe('personalView', () => {
  it('sin registro devuelve los 10 campos y updatedAt a null', () => {
    const v = personalView(null);
    expect(Object.keys(v)).toHaveLength(11);
    expect(Object.values(v).every((x) => x === null)).toBe(true);
  });
});
