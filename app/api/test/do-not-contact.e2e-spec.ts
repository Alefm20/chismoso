import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

describe('DoNotContact (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const plugin = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const hash = createHash('sha256').update('jane.doe@acme-dnc.test').digest('hex');
  // Solo lo que crea este test: la fila por su hash y los eventos de su id.
  const cleanup = async () => {
    const rows = await prisma.doNotContact.findMany({ where: { valueHash: hash } });
    const ids = rows.map((r) => r.id);
    await prisma.auditEvent.deleteMany({ where: { entityType: 'DoNotContact', entityId: { in: [...ids, ...createdIds] } } });
    await prisma.doNotContact.deleteMany({ where: { valueHash: hash } });
  };
  const createdIds: string[] = [];
  const mine = () => prisma.doNotContact.findMany({ where: { valueHash: hash } });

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

  it('exige clave de cliente', async () => {
    await http().get('/do-not-contact').expect(401);
  });

  it('añade, es idempotente, lista el valor completo sin hash y audita', async () => {
    const body = { value: 'Jane.Doe@Acme-Dnc.test', reason: 'MANUAL', note: 'pidió parar' };
    const a = await http().post('/do-not-contact').set('x-client-key', web()).send(body).expect(201);
    const b = await http().post('/do-not-contact').set('x-client-key', web()).send({ ...body, value: 'jane.doe@acme-dnc.test ' }).expect(201);
    expect(b.body.id).toBe(a.body.id);
    createdIds.push(a.body.id);
    expect(await mine()).toHaveLength(1);

    const list = await http().get('/do-not-contact').set('x-client-key', plugin()).expect(200);
    const item = list.body.find((r: { id: string }) => r.id === a.body.id);
    expect(item).toMatchObject({ kind: 'EMAIL', reason: 'MANUAL', note: 'pidió parar', value: 'jane.doe@acme-dnc.test' });
    expect(item.valueHash).toBeUndefined();

    const events = await prisma.auditEvent.findMany({ where: { entityType: 'DoNotContact', entityId: a.body.id } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: 'do_not_contact.added', actorType: 'PERSON' });
      });

  it('valida el cuerpo (400)', async () => {
    await http().post('/do-not-contact').set('x-client-key', web()).send({ value: 'x@y.test', reason: 'NOPE' }).expect(400);
    await http().post('/do-not-contact').set('x-client-key', web()).send({ value: 'sin-forma', reason: 'MANUAL' }).expect(400);
  });

  it('el plugin no puede quitar (403 auditado); la persona sí, y queda auditado', async () => {
    const [row] = await mine();
    await http().delete(`/do-not-contact/${row.id}`).set('x-client-key', plugin()).expect(403);
    expect(await mine()).toHaveLength(1);
    expect(await prisma.auditEvent.count({ where: { action: 'do_not_contact.remove_denied', entityId: row.id } })).toBe(1);

    await http().delete(`/do-not-contact/${row.id}`).set('x-client-key', web()).expect(200);
    expect(await mine()).toHaveLength(0);
    const removed = await prisma.auditEvent.findFirst({ where: { action: 'do_not_contact.removed', entityId: row.id } });
    expect(removed?.actorType).toBe('PERSON');
    await http().delete(`/do-not-contact/${row.id}`).set('x-client-key', web()).expect(404);
  });
});
