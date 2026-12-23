import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('Oferta a mano (e2e, DEC-105)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const DESC = 'Buscamos una persona con experiencia en NestJS y PostgreSQL para el equipo de plataforma.';
  const COMPANY = 'Manual Offer Test SL';

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    const companies = await prisma.company.findMany({ where: { name: COMPANY }, select: { id: true } });
    const ids = companies.map((c) => c.id);
    const ops = await prisma.jobOpportunity.findMany({ where: { companyId: { in: ids } }, select: { id: true } });
    const opIds = ops.map((o) => o.id);
    await prisma.opportunityAssessment.deleteMany({ where: { jobOpportunityId: { in: opIds } } });
    await prisma.jobOpportunity.deleteMany({ where: { id: { in: opIds } } });
    await prisma.company.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  const post = (body: object, key = webKey()) =>
    request(app.getHttpServer()).post('/opportunities/manual').set('x-client-key', key).send(body);

  let firstId: string;

  it('crea la oferta en la fuente «Añadida a mano» sin URL (URL sintética manual:<hash>)', async () => {
    const res = await post({ title: 'Backend Developer', company: COMPANY, description: DESC, location: 'Madrid' }).expect(201);
    expect(res.body.created).toBe(true);
    firstId = res.body.opportunity.id;
    expect(res.body.opportunity.originalUrl).toMatch(/^manual:[0-9a-f]{64}$/);
    const row = await prisma.jobOpportunity.findUniqueOrThrow({ where: { id: firstId }, include: { source: true, company: true } });
    expect(row.source.name).toBe('Añadida a mano');
    expect(row.company.name).toBe(COMPANY);
    expect(row.location).toBe('Madrid');
    const audit = await prisma.auditEvent.findFirst({ where: { entityId: firstId, action: 'opportunity.created_manual' } });
    expect(audit).not.toBeNull();
  });

  it('el mismo contenido (otra grafía) devuelve la existente con created:false', async () => {
    const res = await post(
      { title: '  BACKEND   developer', company: COMPANY.toLowerCase(), description: DESC.toUpperCase() },
      pluginKey(),
    ).expect(201);
    expect(res.body.created).toBe(false);
    expect(res.body.opportunity.id).toBe(firstId);
  });

  it('con URL: crea y la misma URL se reutiliza aunque cambie el texto', async () => {
    const url = 'https://manual-offer-test.example/jobs/42';
    const a = await post({ title: 'Frontend', company: COMPANY, description: DESC, url }).expect(201);
    expect(a.body.created).toBe(true);
    expect(a.body.opportunity.originalUrl).toBe(url);
    const b = await post({ title: 'Otro título', company: COMPANY, description: `${DESC} Más texto.`, url }).expect(201);
    expect(b.body.created).toBe(false);
    expect(b.body.opportunity.id).toBe(a.body.opportunity.id);
  });

  it('valida el cuerpo: 400', async () => {
    await post({ title: '', company: COMPANY, description: DESC }).expect(400);
    await post({ title: 'x', company: COMPANY, description: 'corta' }).expect(400);
    await post({ title: 'x', company: COMPANY, description: DESC, url: 'ftp://x.example' }).expect(400);
  });

  it('exige clave de cliente', async () => {
    await request(app.getHttpServer()).post('/opportunities/manual').send({ title: 'x', company: COMPANY, description: DESC }).expect(401);
  });

  it('GET /opportunities?q filtra por título o empresa y GET /:id trae la empresa', async () => {
    const list = await request(app.getHttpServer()).get('/opportunities').query({ q: 'backend developer' }).set('x-client-key', webKey()).expect(200);
    expect(list.body.map((o: { id: string }) => o.id)).toContain(firstId);
    const none = await request(app.getHttpServer()).get('/opportunities').query({ q: 'zzz-inexistente-zzz' }).set('x-client-key', webKey()).expect(200);
    expect(none.body).toEqual([]);
    const one = await request(app.getHttpServer()).get(`/opportunities/${firstId}`).set('x-client-key', webKey()).expect(200);
    expect(one.body.company.name).toBe(COMPANY);
  });

  it('misma oferta con la empresa escrita distinto, o pegada sin URL y luego con URL, o misma URL con otra empresa: created:false', async () => {
    const d = `${DESC} Variante única e2e.`;
    const a = await post({ title: 'Dedupe QA', company: COMPANY, description: d }).expect(201);
    expect(a.body.created).toBe(true);
    const b = await post({ title: 'Dedupe QA', company: `${COMPANY} S.L.`, description: d }).expect(201);
    expect(b.body).toMatchObject({ created: false, opportunity: { id: a.body.opportunity.id } });
    const c = await post({ title: 'Dedupe QA', company: COMPANY, description: d, url: 'https://manual-offer-test.example/jobs/qa' }).expect(201);
    expect(c.body).toMatchObject({ created: false, opportunity: { id: a.body.opportunity.id } });
    const u = 'https://manual-offer-test.example/jobs/77';
    const e = await post({ title: 'Otro', company: COMPANY, description: `${DESC} Url 77.`, url: u }).expect(201);
    const f = await post({ title: 'Otro', company: 'Empresa distinta', description: `${DESC} Url 77 bis.`, url: u }).expect(201);
    expect(f.body).toMatchObject({ created: false, opportunity: { id: e.body.opportunity.id } });
  });

  it('primero con URL y luego sin URL (mismo contenido) -> created:false', async () => {
    const d = `${DESC} Variante con url primero.`;
    const a = await post({ title: 'Url primero', company: COMPANY, description: d, url: 'https://manual-offer-test.example/jobs/first' }).expect(201);
    expect(a.body.created).toBe(true);
    const b = await post({ title: 'Url primero', company: COMPANY, description: d }).expect(201);
    expect(b.body).toMatchObject({ created: false, opportunity: { id: a.body.opportunity.id } });
  });

  it('GET /opportunities?limit recorta en la API', async () => {
    const r = await request(app.getHttpServer()).get('/opportunities').query({ limit: 1 }).set('x-client-key', webKey()).expect(200);
    expect(r.body).toHaveLength(1);
    await request(app.getHttpServer()).get('/opportunities').query({ limit: 0 }).set('x-client-key', webKey()).expect(400);
  });
});
