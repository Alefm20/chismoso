import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('GET /health (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers ok with the database up', () => {
    return request(app.getHttpServer())
      .get('/health')
      .set('x-client-key', process.env.WEB_CLIENT_KEY as string)
      .expect(200)
      .expect({ status: 'ok', db: 'up' });
  });

  it('rejects requests without a client key', () => {
    return request(app.getHttpServer()).get('/health').expect(401);
  });
});
