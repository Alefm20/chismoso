// Integración de /fx contra Postgres real (rol de runtime). Series propias por
// ejecución; la empresa principal es la sembrada, porque la base solo admite una.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { ExchangeRateService, todayIn } from '../../src/modules/fx/exchange-rate.service.js';
import { FxService } from '../../src/modules/fx/fx.service.js';
import { TenantDb } from '../../src/core/prisma/tenant-db.js';
import { cleanupTenants, cleanupUsers, createOwnerPrisma, createPg } from '../db/helpers.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from '../auth/helpers.js';

describe('Tasas de cambio /fx (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  const tenants: string[] = [];
  const emails: string[] = [];
  const principalUsers: string[] = [];
  const S1 = `TEST1-${randomUUID().slice(0, 6)}`;
  const S2 = `TEST2-${randomUUID().slice(0, 6)}`;
  /** Para los casos de sentido, fechas y carreras: cada test usa sus propios pares. */
  const S3 = `TEST3-${randomUUID().slice(0, 6)}`;
  let principal: string;
  let clientA: string;
  let clientB: string;
  let pCookie: string;
  let aCookie: string;
  let bCookie: string;

  const api = () => webClient(app);

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    await owner.exchangeRateSeries.createMany({ data: [{ key: S1, name: 'Serie test 1' }, { key: S2, name: 'Serie test 2' }, { key: S3, name: 'Serie test 3' }] });
    const p = await owner.tenant.findFirstOrThrow({ where: { isPrincipal: true } });
    const a = await createTenant(owner, 'FXA');
    const b = await createTenant(owner, 'FXB');
    principal = p.id;
    clientA = a.id;
    clientB = b.id;
    tenants.push(a.id, b.id);
    const compras = await templateRoleId(owner, 'compras');
    const pm = await createMember(owner, principal, compras);
    const am = await createMember(owner, clientA, compras);
    const bm = await createMember(owner, clientB, compras);
    principalUsers.push(pm.id);
    emails.push(am.email, bm.email);
    pCookie = await sessionCookie(pm.id);
    aCookie = await sessionCookie(am.id);
    bCookie = await sessionCookie(bm.id);
  });

  afterAll(async () => {
    await cleanupTenants(tenants, emails);
    if (principalUsers.length > 0) await cleanupUsers(principalUsers);
    if (owner) {
      await owner.exchangeRate.deleteMany({ where: { series: { key: { in: [S1, S2, S3] } } } });
      await owner.exchangeRateSeries.deleteMany({ where: { key: { in: [S1, S2, S3] } } });
      await owner.$disconnect();
    }
    await app?.close();
  });

  const postRate = (cookie: string, tenant: string, body: object) => api().post('/fx/rates').set('Cookie', cookie).set('X-Tenant-Id', tenant).send(body);

  const postImport = (seriesKey: string, lines: string[], dryRun: boolean) =>
    api().post('/fx/rates/import').set('Cookie', pCookie).set('X-Tenant-Id', principal).send({ seriesKey, content: ['fecha,desde,hasta,tasa', ...lines].join('\n'), dryRun });
  const storedPairs = async (a: string, b: string) => {
    const found = await owner.exchangeRate.findMany({ where: { series: { key: S3 }, from: { in: [a, b] }, to: { in: [a, b] } }, orderBy: { date: 'asc' } });
    return found.map((r) => `${r.from}→${r.to}`);
  };

  /**
   * Fuerza la carrera: con la tabla cerrada a inserciones, espera a que todas las
   * escrituras estén detenidas (ya han leído lo que van a leer) y las suelta a la vez.
   */
  async function race<T>(...writes: (() => Promise<T>)[]): Promise<T[]> {
    const pg = await createPg('owner');
    try {
      await pg.query('BEGIN');
      await pg.query('LOCK TABLE exchange_rate IN SHARE MODE');
      const all = Promise.all(writes.map((w) => w()));
      await vi.waitFor(async () => {
        const { rows } = await pg.query("SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
        expect(rows[0].n).toBe(writes.length);
      }, { timeout: 3000, interval: 20 });
      await pg.query('COMMIT');
      return await all;
    } finally {
      await pg.end();
    }
  }

  it('el principal carga tasas (con AuditEvent) y convert usa la vigente', async () => {
    const r1 = await postRate(pCookie, principal, { seriesKey: S1, from: 'usd', to: 'CUP', date: '2026-12-01', rate: '300' });
    expect(r1.status).toBe(201);
    expect(r1.body).toMatchObject({ seriesKey: S1, from: 'USD', to: 'CUP', rate: '300.0000', date: '2026-12-01' });
    await postRate(pCookie, principal, { seriesKey: S1, from: 'USD', to: 'CUP', date: '2026-12-15', rate: '320' }).expect(201);
    await postRate(pCookie, principal, { seriesKey: S2, from: 'USD', to: 'CUP', date: '2026-12-01', rate: '120.5' }).expect(201);

    const conv = await api()
      .get('/fx/convert')
      .query({ amount: '100', from: 'USD', to: 'CUP', date: '2026-12-10', series: S1 })
      .set('Cookie', aCookie)
      .set('X-Tenant-Id', clientA)
      .expect(200);
    expect(conv.body).toEqual({ amount: '30000.0000', rate: '300.0000', rateDate: '2026-12-01', seriesKey: S1, inverse: false });

    const none = await api()
      .get('/fx/convert')
      .query({ amount: '100', from: 'USD', to: 'CUP', date: '2026-11-30', series: S1 })
      .set('Cookie', aCookie)
      .set('X-Tenant-Id', clientA);
    expect(none.status).toBe(422);
    expect(none.body.error.code).toBe('FX_NO_RATE');

    const inv = await api()
      .get('/fx/convert')
      .query({ amount: '32000', from: 'CUP', to: 'USD', date: '2026-12-20', series: S1 })
      .set('Cookie', aCookie)
      .set('X-Tenant-Id', clientA)
      .expect(200);
    expect(inv.body).toMatchObject({ amount: '100.0000', inverse: true, rateDate: '2026-12-15' });

    const at = await api().get('/fx/rates/at').query({ series: S1, from: 'USD', to: 'CUP', date: '2026-12-31' }).set('Cookie', aCookie).set('X-Tenant-Id', clientA).expect(200);
    expect(at.body).toEqual({ rate: '320.0000', date: '2026-12-15' });

    const page = await api().get('/fx/rates').query({ series: S1, desde: '2026-12-02' }).set('Cookie', aCookie).set('X-Tenant-Id', clientA).expect(200);
    expect(page.body.total).toBe(1);
    expect(page.body.items[0]).toMatchObject({ rate: '320.0000', date: '2026-12-15' });

    const audit = await owner.auditEvent.findMany({ where: { tenantId: principal, userId: principalUsers[0], entityType: 'exchange_rate', action: 'tasas.crear' } });
    expect(audit).toHaveLength(3);
    expect(audit[0].after).toMatchObject({ seriesKey: expect.stringMatching(/^TEST/) });
  });

  it('duplicado para la misma fecha da 409; la corrección por PATCH queda auditada con antes/después', async () => {
    const dup = await postRate(pCookie, principal, { seriesKey: S1, from: 'USD', to: 'CUP', date: '2026-12-01', rate: '301' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('FX_RATE_EXISTS');

    const bad = await postRate(pCookie, principal, { seriesKey: S1, from: 'USD', to: 'CUP', date: '2026-12-02', rate: '0' });
    expect(bad.status).toBe(422);

    const list = await api().get('/fx/rates').query({ series: S1, desde: '2026-12-01', hasta: '2026-12-01' }).set('Cookie', pCookie).set('X-Tenant-Id', principal).expect(200);
    const id = list.body.items[0].id as string;
    const fixed = await api().patch(`/fx/rates/${id}`).set('Cookie', pCookie).set('X-Tenant-Id', principal).send({ rate: '305.25' }).expect(200);
    expect(fixed.body.rate).toBe('305.2500');
    const ev = await owner.auditEvent.findFirstOrThrow({ where: { tenantId: principal, userId: principalUsers[0], action: 'tasas.corregir', entityId: id } });
    expect(ev.before).toMatchObject({ rate: '300.0000' });
    expect(ev.after).toMatchObject({ rate: '305.2500' });
  });

  it('un tenant cliente recibe 403 al cargar o corregir una tasa y 200 al elegir su uso', async () => {
    const res = await postRate(aCookie, clientA, { seriesKey: S1, from: 'USD', to: 'CUP', date: '2026-12-05', rate: '310' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FX_PRINCIPAL_ONLY');
    const imp = await api().post('/fx/rates/import').set('Cookie', aCookie).set('X-Tenant-Id', clientA).send({ seriesKey: S1, content: 'fecha,desde,hasta,tasa\n2026-12-05,USD,CUP,1', dryRun: false });
    expect(imp.status).toBe(403);
    // Sin permiso para escribir, el archivo ni se abre: un .xlsx roto también da 403, no IMPORT_INVALID_FILE.
    const broken = await api().post('/fx/rates/import').set('Cookie', aCookie).set('X-Tenant-Id', clientA).send({ seriesKey: S1, format: 'xlsx', content: 'UEsDBA==' });
    expect([broken.status, broken.body.error.code]).toEqual([403, 'FX_PRINCIPAL_ONLY']);

    const ventas = await api().put('/fx/usage/VENTAS').set('Cookie', aCookie).set('X-Tenant-Id', clientA).send({ seriesKey: S1 });
    expect(ventas.status).toBe(200);
    expect(ventas.body).toMatchObject({ usage: 'VENTAS', seriesKey: S1 });
    await api().put('/fx/usage/IMPORTACION').set('Cookie', aCookie).set('X-Tenant-Id', clientA).send({ seriesKey: S2 }).expect(200);
    await api().put('/fx/usage/VENTAS').set('Cookie', bCookie).set('X-Tenant-Id', clientB).send({ seriesKey: S2 }).expect(200);
    const ev = await owner.auditEvent.findMany({ where: { tenantId: clientA, action: 'tasas.uso' } });
    expect(ev).toHaveLength(2);
    await api().put('/fx/usage/OTRO').set('Cookie', aCookie).set('X-Tenant-Id', clientA).send({ seriesKey: S1 }).expect(422);
  });

  it('la misma empresa obtiene una tasa distinta según el uso', async () => {
    const q = { amount: '1', from: 'USD', to: 'CUP', date: '2026-12-10' };
    const v = await api().get('/fx/convert').query({ ...q, usage: 'VENTAS' }).set('Cookie', aCookie).set('X-Tenant-Id', clientA).expect(200);
    const i = await api().get('/fx/convert').query({ ...q, usage: 'IMPORTACION' }).set('Cookie', aCookie).set('X-Tenant-Id', clientA).expect(200);
    expect([v.body.seriesKey, v.body.amount]).toEqual([S1, '305.2500']);
    expect([i.body.seriesKey, i.body.amount]).toEqual([S2, '120.5000']);
    const m = await api().get('/fx/convert').query({ ...q, usage: 'MERCADO' }).set('Cookie', aCookie).set('X-Tenant-Id', clientA);
    expect(m.status).toBe(422);
    expect(m.body.error.code).toBe('FX_NO_SERIES');

    // También desde el servicio exportado (contrato de S6-A y S10-A) dentro de TenantDb.run.
    const db = app.get(TenantDb);
    const svc = app.get(ExchangeRateService);
    const r = await db.run(clientA, (tx) => svc.convert({ ...q, usage: 'IMPORTACION' }, tx));
    expect(r).toMatchObject({ seriesKey: S2, amount: '120.5000' });
  });

  it('con la sesión de A no se ve el uso de B', async () => {
    const a = await api().get('/fx/usage').set('Cookie', aCookie).set('X-Tenant-Id', clientA).expect(200);
    expect(a.body.find((u: { usage: string }) => u.usage === 'VENTAS').seriesKey).toBe(S1);
    expect(a.body.find((u: { usage: string }) => u.usage === 'MERCADO').seriesKey).toBeNull();
    const cross = await api().get('/fx/usage').set('Cookie', aCookie).set('X-Tenant-Id', clientB);
    expect(cross.status).toBe(403);
    const b = await api().get('/fx/usage').set('Cookie', bCookie).set('X-Tenant-Id', clientB).expect(200);
    expect(b.body.find((u: { usage: string }) => u.usage === 'VENTAS').seriesKey).toBe(S2);
    expect(b.body.find((u: { usage: string }) => u.usage === 'IMPORTACION').seriesKey).toBeNull();
  });

  it('importación CSV: vista previa sin escribir y confirmación que crea solo las nuevas', async () => {
    const content = 'fecha;desde;hasta;tasa\n2026-12-15;USD;CUP;999\n2026-12-20;USD;CUP;330,5\n2026-12-21;USD;CUP;-1\n2026-12-20;USD;CUP;331\n';
    const send = (dryRun: boolean) => api().post('/fx/rates/import').set('Cookie', pCookie).set('X-Tenant-Id', principal).send({ seriesKey: S1, content, dryRun });
    const preview = await send(true);
    expect(preview.status).toBe(201);
    expect(preview.body.rows.map((r: { status: string }) => r.status)).toEqual(['EXISTE', 'NUEVA', 'ERROR', 'ERROR']);
    expect(preview.body).toMatchObject({ dryRun: true, created: 0, skipped: 1, errors: 2 });
    expect(preview.body.rows.map((r: { storedRate: string | null }) => r.storedRate)).toEqual(['320.0000', null, null, null]);
    expect(preview.body.rows[0].rate).toBe('999');
    expect(await owner.exchangeRate.count({ where: { series: { key: S1 } } })).toBe(2);
    expect(await owner.auditEvent.count({ where: { tenantId: principal, userId: principalUsers[0], action: 'tasas.importar' } })).toBe(0); // la vista previa no audita
    const done = await send(false);
    expect(done.body).toMatchObject({ dryRun: false, created: 1 });
    const ev = await owner.auditEvent.findFirstOrThrow({ where: { tenantId: principal, userId: principalUsers[0], action: 'tasas.importar' } });
    expect(ev.after).toMatchObject({ seriesKey: S1, created: 1, total: 1, truncated: false, rates: [{ date: '2026-12-20', from: 'USD', to: 'CUP', rate: '330.5' }] });
    const at = await api().get('/fx/rates/at').query({ series: S1, from: 'USD', to: 'CUP', date: '2026-12-31' }).set('Cookie', pCookie).set('X-Tenant-Id', principal).expect(200);
    expect(at.body).toEqual({ rate: '330.5000', date: '2026-12-20' });
    const xlsx = await api().post('/fx/rates/import').set('Cookie', pCookie).set('X-Tenant-Id', principal).send({ seriesKey: S1, format: 'xlsx', content: 'UEsDBA==', dryRun: true });
    expect(xlsx.status).toBe(422);
    expect(xlsx.body.error.code).toBe('IMPORT_INVALID_FILE'); // no es un zip válido
    expect(await owner.auditEvent.count({ where: { tenantId: principal, userId: principalUsers[0], action: 'tasas.importar' } })).toBe(1); // ni la vista previa ni el 422 dejan AuditEvent
  });

  it('importa un .xlsx en base64 (vista previa y confirmación) con la misma validación que el CSV', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tasas');
    ws.addRow(['fecha', 'desde', 'hasta', 'tasa']);
    ws.addRow([new Date(Date.UTC(2026, 11, 22)), 'USD', 'CUP', 340]);
    ws.addRow(['2026-12-23', 'USD', 'USD', 1]);
    const content = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const send = (dryRun: boolean) =>
      api().post('/fx/rates/import').set('Cookie', pCookie).set('X-Tenant-Id', principal).send({ seriesKey: S1, format: 'xlsx', content, dryRun });
    const preview = await send(true);
    expect(preview.status).toBe(201);
    expect(preview.body.rows.map((r: { status: string }) => r.status)).toEqual(['NUEVA', 'ERROR']);
    const done = await send(false);
    expect(done.body).toMatchObject({ created: 1 });
    expect(await owner.exchangeRate.count({ where: { series: { key: S1 }, date: new Date('2026-12-22T00:00:00Z') } })).toBe(1);
  });

  it('defensa en la base: chismoso_app no escribe exchange_rate; chismoso_global_admin solo desde el tenant principal', async () => {
    const pg = await createPg('runtime');
    try {
      await pg.query('BEGIN');
      await pg.query('SET LOCAL ROLE chismoso_app');
      await expect(pg.query("UPDATE exchange_rate SET rate = rate WHERE \"from\" = 'USD'")).rejects.toThrow(/permission denied/);
      await pg.query('ROLLBACK');
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.tenant_id', $1, true)", [clientA]);
      await pg.query('SET LOCAL ROLE chismoso_global_admin');
      await expect(pg.query("UPDATE exchange_rate SET rate = rate WHERE \"from\" = 'USD'")).rejects.toThrow(/tenant principal/);
      await pg.query('ROLLBACK');
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.tenant_id', $1, true)", [principal]);
      await pg.query('SET LOCAL ROLE chismoso_global_admin');
      const ok = await pg.query("UPDATE exchange_rate SET rate = rate WHERE \"from\" = 'USD'");
      expect(ok.rowCount).toBeGreaterThan(0);
      await pg.query('ROLLBACK');
    } finally {
      await pg.end();
    }
  });

  it('solo la importación admite cuerpos de más de 100 kB, y con tope', async () => {
    const post = (path: string, size: number) =>
      api().post(path).set('Cookie', pCookie).set('X-Tenant-Id', principal).send({ seriesKey: S1, content: `fecha,desde,hasta,tasa\n2026-12-01,USD,CUP,1\n${' '.repeat(size)}`, dryRun: true });
    await post('/fx/rates/import', 1_000_000).expect(201);
    await post('/fx/rates/import', 3_500_000).expect(413);
    await post('/fx/rates', 200_000).expect(413);
  });
  it('repetir la importación, también a la vez, no duplica ni cambia tasas', async () => {
    const send = (rate: string) =>
      api().post('/fx/rates/import').set('Cookie', pCookie).set('X-Tenant-Id', principal).send({ seriesKey: S2, content: `fecha,desde,hasta,tasa\n2026-10-01,USD,CUP,${rate}\n2026-10-02,USD,CUP,${rate}\n`, dryRun: false });
    const both = await Promise.all([send('410'), send('410')]);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(both.reduce((n, r) => n + (r.body.created as number), 0)).toBe(2);
    const again = await send('999');
    expect(again.body).toMatchObject({ created: 0, skipped: 2, errors: 0 });
    const rates = await owner.exchangeRate.findMany({ where: { series: { key: S2 }, date: { in: [new Date('2026-10-01'), new Date('2026-10-02')] } } });
    expect(rates.map((r) => r.rate.toFixed(4))).toEqual(['410.0000', '410.0000']);
  });

  it('una importación de 5.000 filas cabe en la transacción', async () => {
    const day = (i: number) => new Date(Date.UTC(2000, 0, 1 + i)).toISOString().slice(0, 10);
    const content = ['fecha,desde,hasta,tasa', ...Array.from({ length: 5000 }, (_, i) => `${day(i)},MLC,CUP,${i + 1}.25`)].join('\n');
    const load = () => app.get(FxService).importRates(principal, { seriesKey: S2, format: 'csv', content, dryRun: false });
    expect(await load()).toMatchObject({ created: 5000, skipped: 0, errors: 0 });
    expect(await load()).toMatchObject({ created: 0, skipped: 5000, errors: 0 });
  });

  it('valida en la API: tasa cero o negativa, más de 4 decimales, número sin comillas y fecha imposible dan 422', async () => {
    const good = { seriesKey: S1, from: 'USD', to: 'CUP', date: '2026-11-15', rate: '300' };
    for (const bad of [{ rate: '0' }, { rate: '0.0000' }, { rate: '-5' }, { rate: '1.00005' }, { rate: 300 }, { date: '2026-02-30' }, { to: 'USD' }]) {
      const res = await postRate(pCookie, principal, { ...good, ...bad });
      expect(res.status, JSON.stringify(bad)).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const conv = await api().get('/fx/convert').query({ amount: '1', from: 'USD', to: 'CUP', date: '2026-02-30', series: S1 }).set('Cookie', pCookie).set('X-Tenant-Id', principal);
    expect(conv.status).toBe(422);
    expect(await owner.exchangeRate.count({ where: { series: { key: S1 }, date: new Date('2026-11-15') } })).toBe(0);
  });

  it('quien solo tiene tasas.ver consulta pero no escribe', async () => {
    const reader = await createMember(owner, principal, await templateRoleId(owner, 'solo-lectura'));
    principalUsers.push(reader.id);
    const cookie = await sessionCookie(reader.id);
    await api().get('/fx/series').set('Cookie', cookie).set('X-Tenant-Id', principal).expect(200);
    const res = await postRate(cookie, principal, { seriesKey: S1, from: 'USD', to: 'CUP', date: '2026-11-16', rate: '300' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('dos altas simultáneas de la misma fecha: una 201 y otra 409 FX_RATE_EXISTS (no CONFLICT genérico)', async () => {
    const body = { seriesKey: S2, from: 'EUR', to: 'CUP', date: '2026-12-03', rate: '330' };
    const res = await Promise.all(Array.from({ length: 4 }, () => postRate(pCookie, principal, body)));
    expect(res.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409, 409, 409]);
    for (const r of res.filter((x) => x.status === 409)) expect(r.body.error.code).toBe('FX_RATE_EXISTS');
  });

  it('el CUP nunca es el origen, ni en el alta ni en la importación', async () => {
    const res = await postRate(pCookie, principal, { seriesKey: S3, from: 'cup', to: 'USD', date: '2026-12-01', rate: '0.0033' });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'FX_CUP_ORIGIN', message: expect.stringContaining('USD→CUP') });
    for (const dryRun of [true, false]) {
      const imp = await postImport(S3, ['2026-12-01,CUP,USD,0.0033'], dryRun);
      expect(imp.body).toMatchObject({ created: 0, errors: 1, rows: [{ status: 'ERROR', errorCode: 'FX_CUP_ORIGIN' }] });
    }
    expect(await storedPairs('CUP', 'USD')).toEqual([]);
  });

  it('un par sin CUP se guarda en un solo sentido: el de la serie', async () => {
    await postRate(pCookie, principal, { seriesKey: S3, from: 'EUR', to: 'USD', date: '2026-12-01', rate: '1.08' }).expect(201);
    const res = await postRate(pCookie, principal, { seriesKey: S3, from: 'USD', to: 'EUR', date: '2026-12-02', rate: '0.92' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'FX_OPPOSITE_DIRECTION', message: expect.stringContaining('EUR→USD') });
    for (const dryRun of [true, false]) {
      const imp = await postImport(S3, ['2026-12-03,USD,EUR,0.92', '2026-12-03,EUR,USD,1.09'], dryRun);
      expect(imp.body.rows).toMatchObject([{ status: 'ERROR', errorCode: 'FX_OPPOSITE_DIRECTION' }, { status: 'NUEVA', errorCode: null }]);
    }
    expect(await storedPairs('EUR', 'USD')).toEqual(['EUR→USD', 'EUR→USD']);
    // Otra serie decide su propio sentido.
    await postRate(pCookie, principal, { seriesKey: S2, from: 'USD', to: 'EUR', date: '2026-12-02', rate: '0.92' }).expect(201);
  });

  it('los dos sentidos en el mismo archivo: ninguno se guarda, porque no se sabe cuál es el bueno', async () => {
    for (const dryRun of [true, false]) {
      const imp = await postImport(S3, ['2026-12-01,GBP,USD,1.25', '2026-12-02,USD,GBP,0.8', '2026-12-01,CAD,USD,0.7'], dryRun);
      expect(imp.body.rows).toMatchObject([{ errorCode: 'FX_OPPOSITE_DIRECTION' }, { errorCode: 'FX_OPPOSITE_DIRECTION' }, { status: 'NUEVA' }]);
    }
    expect(await storedPairs('GBP', 'USD')).toEqual([]);
  });

  it('sentidos contrarios a la vez, por alta o por importación: solo entra uno', async () => {
    const altas = await race(
      async () => postRate(pCookie, principal, { seriesKey: S3, from: 'CHF', to: 'USD', date: '2026-12-01', rate: '1.12' }),
      async () => postRate(pCookie, principal, { seriesKey: S3, from: 'USD', to: 'CHF', date: '2026-12-02', rate: '0.89' }),
    );
    expect(altas.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
    expect(await storedPairs('CHF', 'USD')).toHaveLength(1);
    const cargas = await race(async () => postImport(S3, ['2026-12-01,JPY,USD,0.0066'], false), async () => postImport(S3, ['2026-12-02,USD,JPY,150'], false));
    expect(cargas.map((r) => r.body.created as number).sort((a, b) => a - b)).toEqual([0, 1]);
    expect(await storedPairs('JPY', 'USD')).toHaveLength(1);
  });

  it('fechas disparatadas: ni antes de 2000 ni después de mañana en Cuba', async () => {
    const inDays = (n: number) => new Date(Date.parse(todayIn('America/Havana')) + n * 86_400_000).toISOString().slice(0, 10);
    const rate = (date: string) => ({ seriesKey: S3, from: 'MLC', to: 'CUP', date, rate: '200' });
    for (const date of ['1999-12-31', '0001-12-01', '2062-12-01', inDays(2)]) {
      const res = await postRate(pCookie, principal, rate(date));
      expect(res.status, date).toBe(422);
      expect(res.body.error.code).toBe('FX_DATE_RANGE');
      const imp = await postImport(S3, [`${date},MLC,CUP,200`], false);
      expect(imp.body).toMatchObject({ created: 0, rows: [{ status: 'ERROR', errorCode: 'FX_DATE_RANGE' }] });
    }
    await postRate(pCookie, principal, rate('2000-01-01')).expect(201);
    await postRate(pCookie, principal, rate(inDays(1))).expect(201);
  });

  it('dos importaciones a la vez: rows, skipped y auditoría dicen lo que insertó cada una', async () => {
    type Result = { created: number; skipped: number; rows: { date: string; rate: string; status: string; storedRate: string | null }[] };
    const line = (rate: number) => (d: number) => `2026-11-${10 + d},AUD,CUP,${rate}`;
    const [a, b] = (await race(async () => postImport(S3, [1, 2, 3].map(line(200)), false), async () => postImport(S3, [4, 3, 2].map(line(201)), false))).map((r) => r.body as Result);
    expect(a.created + b.created).toBe(4);
    expect(a.skipped + b.skipped).toBe(2);
    const inserted = (r: Result) => r.rows.filter((x) => x.status === 'NUEVA').map((x) => `${x.date} ${x.rate}`).sort();
    const events = await owner.auditEvent.findMany({ where: { tenantId: principal, userId: principalUsers[0], action: 'tasas.importar' }, orderBy: { occurredAt: 'desc' }, take: 2 });
    const audited = events.map((e) => (e.after as { rates: { date: string; rate: string }[] }).rates.map((x) => `${x.date} ${x.rate}`).sort().join());
    expect(audited.sort()).toEqual([inserted(a).join(), inserted(b).join()].sort());
    const stored = await owner.exchangeRate.findMany({ where: { series: { key: S3 }, from: 'AUD' } });
    expect([...inserted(a), ...inserted(b)].sort()).toEqual(stored.map((r) => `${r.date.toISOString().slice(0, 10)} ${r.rate.toString()}`).sort());
    for (const r of [a, b]) {
      expect(inserted(r)).toHaveLength(r.created);
      for (const x of r.rows.filter((y) => y.status === 'EXISTE')) expect(x.storedRate).toBe(x.rate === '200' ? '201.0000' : '200.0000');
    }
  });

  it('una serie archivada no convierte ni acepta altas, importaciones o correcciones', async () => {
    const { body } = await postRate(pCookie, principal, { seriesKey: S3, from: 'MXN', to: 'CUP', date: '2026-12-01', rate: '20' }).expect(201);
    await owner.exchangeRateSeries.update({ where: { key: S3 }, data: { archivedAt: new Date() } });
    const get = (path: string, query: object) => api().get(path).query(query).set('Cookie', pCookie).set('X-Tenant-Id', principal);
    const answers = [
      await get('/fx/convert', { amount: '1', from: 'MXN', to: 'CUP', date: '2026-12-02', series: S3 }),
      await postRate(pCookie, principal, { seriesKey: S3, from: 'MXN', to: 'CUP', date: '2026-12-02', rate: '21' }),
      await postImport(S3, ['2026-12-02,MXN,CUP,21'], false),
      await api().patch(`/fx/rates/${body.id as string}`).set('Cookie', pCookie).set('X-Tenant-Id', principal).send({ rate: '22' }),
    ];
    expect(answers.map((r) => [r.status, r.body.error?.code])).toEqual(answers.map(() => [422, 'FX_NO_SERIES']));
    expect((await get('/fx/rates/at', { series: S3, from: 'MXN', to: 'CUP', date: '2026-12-02' })).body.error.code).toBe('FX_NO_RATE');
  });

  it('GET /fx/today usa la zona del tenant', async () => {
    await owner.tenant.update({ where: { id: clientA }, data: { timezone: 'Pacific/Kiritimati' } });
    const res = await api().get('/fx/today').set('Cookie', aCookie).set('X-Tenant-Id', clientA).expect(200);
    expect(res.body.timezone).toBe('Pacific/Kiritimati');
    expect(res.body.date).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati' }).format(new Date()));
  });

  it('GET /fx/series lista las series globales', async () => {
    const res = await api().get('/fx/series').set('Cookie', aCookie).set('X-Tenant-Id', clientA).expect(200);
    expect(res.body.map((s: { key: string }) => s.key)).toEqual(expect.arrayContaining([S1, S2, 'BCC', 'ELTOQUE', 'METROPOLITANO', 'MANUAL']));
  });
});
