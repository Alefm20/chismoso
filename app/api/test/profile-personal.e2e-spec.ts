import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('Profile personal data (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  const cleanup = async () => {
    await prisma.auditEvent.deleteMany({ where: { entityType: 'PersonalProfile' } });
    await prisma.personalProfile.deleteMany();
    await prisma.resumeMaster.deleteMany();
    await prisma.jobPreference.deleteMany();
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('GET devuelve vacío cuando no hay datos', async () => {
    const res = await http().get('/profile/personal').set('x-client-key', webKey()).expect(200);
    expect(res.body).toEqual({
      fullName: null, headline: null, email: null, phone: null, location: null,
      portfolioUrl: null, linkedinUrl: null, githubUrl: null, websiteUrl: null, bookingUrl: null, updatedAt: null,
    });
  });

  it('prefill sin CV maestro ni preferencias lo indica en source', async () => {
    const res = await http().get('/profile/personal/prefill').set('x-client-key', webKey()).expect(200);
    expect(res.body.source).toEqual({ resumeMaster: false, preferences: false });
    expect(res.body.fullName).toBeNull();
  });

  it('PUT rechaza correo y URLs inválidas con 400 por campo', async () => {
    const res = await http()
      .put('/profile/personal')
      .set('x-client-key', webKey())
      .send({ fullName: 'Ana', email: 'nope', linkedinUrl: 'javascript:alert(1)' })
      .expect(400);
    expect(Object.keys(res.body.fieldErrors)).toEqual(expect.arrayContaining(['email', 'linkedinUrl']));
  });

  it('PUT guarda, normaliza vacíos y audita before/after', async () => {
    const first = await http()
      .put('/profile/personal')
      .set('x-client-key', webKey())
      .send({ fullName: 'Ana Pérez', headline: 'Dev', email: 'ana@x.dev', phone: '', linkedinUrl: 'linkedin.com/in/ana' })
      .expect(200);
    expect(first.body).toMatchObject({ fullName: 'Ana Pérez', phone: null, linkedinUrl: 'https://linkedin.com/in/ana' });

    await http().put('/profile/personal').set('x-client-key', webKey()).send({ fullName: 'Ana P.' }).expect(200);
    const got = await http().get('/profile/personal').set('x-client-key', webKey()).expect(200);
    // PUT reemplaza: lo no enviado queda a null.
    expect(got.body).toMatchObject({ fullName: 'Ana P.', headline: null, email: null });
    expect(typeof got.body.updatedAt).toBe('string');
    expect(got.body.id).toBeUndefined();

    const events = await prisma.auditEvent.findMany({ where: { action: 'profile.personal.updated' }, orderBy: { occurredAt: 'asc' } });
    expect(events).toHaveLength(2);
    expect(events[0].before).toBeNull();
    expect(events[1].before).toMatchObject({ fullName: 'Ana Pérez' });
    expect(events[1].after).toMatchObject({ fullName: 'Ana P.' });
  });

  it('prefill mapea la cabecera del CV y completa desde preferencias sin escribir', async () => {
    const profile = await prisma.candidateProfile.findFirstOrThrow();
    await prisma.resumeMaster.create({
      data: {
        profileId: profile.id,
        sourceResumeId: 'x',
        content: { header: { name: 'Ana Pérez', title: 'Full-stack', links: [{ label: 'GitHub', url: 'https://github.com/ana' }] }, sections: [] },
      },
    });
    await prisma.jobPreference.create({ data: { profileId: profile.id, data: { phone: '+34 600', email: 'ana@pref.dev' }, confirmedFields: [] } });
    const res = await http().get('/profile/personal/prefill').set('x-client-key', webKey()).expect(200);
    expect(res.body).toMatchObject({ fullName: 'Ana Pérez', headline: 'Full-stack', githubUrl: 'https://github.com/ana', phone: '+34 600', email: 'ana@pref.dev' });
    expect(res.body.source).toEqual({ resumeMaster: true, preferences: true });
    const stored = await prisma.personalProfile.findFirstOrThrow();
    expect(stored.fullName).toBe('Ana P.');
  });

  it('preview renderiza la firma sin escribir y valida la entrada', async () => {
    const res = await http()
      .post('/profile/personal/preview')
      .set('x-client-key', webKey())
      .send({ fullName: 'Borrador Nombre', headline: 'QA' })
      .expect(200);
    expect(res.body.html).toContain('Borrador Nombre');
    expect(res.body.text).toContain('Borrador Nombre');
    await http().post('/profile/personal/preview').set('x-client-key', webKey()).send({ email: 'bad' }).expect(400);
    expect((await prisma.personalProfile.findFirstOrThrow()).fullName).toBe('Ana P.');
  });

  it('PUT con la clave del plugin: 403, sin cambios ni auditoría; la lectura sigue abierta al plugin', async () => {
    await http().put('/profile/personal').set('x-client-key', webKey()).send({ fullName: 'Ana Web' }).expect(200);
    const auditBefore = await prisma.auditEvent.count({ where: { entityType: 'PersonalProfile' } });
    await http().put('/profile/personal').set('x-client-key', pluginKey()).send({ fullName: 'Agente' }).expect(403);
    expect(await prisma.auditEvent.count({ where: { entityType: 'PersonalProfile' } })).toBe(auditBefore);
    const got = await http().get('/profile/personal').set('x-client-key', pluginKey()).expect(200);
    expect(got.body.fullName).toBe('Ana Web');
    await http().get('/profile/personal/prefill').set('x-client-key', pluginKey()).expect(200);
    await http().post('/profile/personal/preview').set('x-client-key', pluginKey()).send({ fullName: 'X' }).expect((r) => expect(r.status).toBeLessThan(300));
  });
});
