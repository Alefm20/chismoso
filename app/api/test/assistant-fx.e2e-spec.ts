// S4-C: el asistente propone una tasa y una persona la confirma. API real, conectada como
// chismoso_api, con el token que recibiría el plugin.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, cleanupUsers, createOwnerPrisma, createPg } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';

type Person = { id: string; cookie: string; tenantId: string };
const SERIES = `TASA-${randomUUID().slice(0, 6)}`;
const NAME = 'Serie de la prueba';

describe('El asistente propone tasas (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let principal: string;
  let otra: string;
  let seriesId: string;
  const users: string[] = [];
  const emails: string[] = [];
  // Ana es Dueña; Compras puede poner tasas pero no aprobar; Ventas solo las ve; Dora, Dueña de otra empresa.
  let ana: Person;
  let compras: Person;
  let ventas: Person;
  let dora: Person;

  const person = async (role: 'dueno' | 'compras' | 'ventas', tenantId: string): Promise<Person> => {
    const u = await createMember(owner, tenantId, await templateRoleId(owner, role));
    if (tenantId === principal) users.push(u.id);
    else emails.push(u.email);
    return { id: u.id, cookie: await sessionCookie(u.id), tenantId };
  };
  const as = (p: Person) => webClient(app).set('Cookie', p.cookie);
  const agent = async (p: Person) => request.agent(app.getHttpServer()).set((await agentSession(owner, p, p.tenantId, { scope: 'rates' })).headers);
  const input = (over: object = {}) => ({ seriesKey: SERIES, from: 'USD', date: '2026-12-10', rate: '420', source: { type: 'persona' }, ...over });
  const propose = async (p: Person, over: object = {}) => (await agent(p)).post('/assistant/proposals').send({ tool: 'save_rate', params: input(over) });
  const confirm = async (p: Person, id: string) => (await as(p).post(`/assistant/proposals/${id}/confirm`).expect(200)).body;
  const stored = async () =>
    (await owner.exchangeRate.findMany({ where: { seriesId }, orderBy: [{ from: 'asc' }, { date: 'asc' }] })).map((r) => `${r.from}→${r.to} ${r.rate.toFixed(4)} ${r.date.toISOString().slice(0, 10)}`);

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    principal = (await owner.tenant.findFirstOrThrow({ where: { isPrincipal: true } })).id;
    otra = (await createTenant(owner, 'TasasAjena')).id;
    seriesId = (await owner.exchangeRateSeries.create({ data: { key: SERIES, name: NAME } })).id;
    [ana, compras, ventas, dora] = [await person('dueno', principal), await person('compras', principal), await person('ventas', principal), await person('dueno', otra)];
  });
  beforeEach(async () => {
    await owner.exchangeRate.deleteMany({ where: { seriesId } });
    await owner.exchangeRate.create({ data: { seriesId, from: 'USD', to: 'CUP', date: new Date('2026-12-01T00:00:00Z'), rate: '415' } });
  });
  afterAll(async () => {
    if (owner) {
      await cleanupTenants([otra].filter(Boolean), emails);
      if (users.length) await cleanupUsers(users);
      await owner.exchangeRate.deleteMany({ where: { series: { key: SERIES } } });
      await owner.exchangeRateSeries.deleteMany({ where: { key: SERIES } });
      await owner.$disconnect();
    }
    await app?.close();
  });

  it('la tarjeta dice serie, par, fecha, valor, tasa anterior y de dónde sale; nada se guarda hasta confirmar', async () => {
    const res = await propose(compras);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ tool: 'save_rate', risk: 'write', status: 'PENDING', waitsFor: 'approver' });
    expect(res.body.summary).toBe(
      `Registrar una tasa nueva: 1 USD = 420 CUP · Serie: ${NAME} (${SERIES}) · Fecha: 2026-12-10 · Tasa anterior: 1 USD = 415 CUP, del 2026-12-01 · Fuente: lo dijo la persona que la pide`,
    );
    expect(await stored()).toEqual(['USD→CUP 415.0000 2026-12-01']);

    const done = await confirm(ana, res.body.id);
    expect(done).toMatchObject({ status: 'CONFIRMED', error: null });
    expect(await stored()).toEqual(['USD→CUP 415.0000 2026-12-01', 'USD→CUP 420.0000 2026-12-10']);
    // La misma auditoría que la pantalla, enlazada a la propuesta y a quien confirmó.
    const audit = await owner.auditEvent.findMany({ where: { proposalId: res.body.id, action: { startsWith: 'tasas.' } } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'tasas.crear', actorType: 'PERSON', origin: 'WEB', userId: ana.id, entityType: 'exchange_rate', after: { seriesKey: SERIES, from: 'USD', to: 'CUP', rate: '420.0000', date: '2026-12-10' } });
  });

  it('el ensayo de la propuesta no deja rastro: ni tasa ni auditoría de tasas', async () => {
    const before = await owner.auditEvent.count({ where: { userId: compras.id, action: { startsWith: 'tasas.' } } });
    expect((await propose(compras)).status).toBe(201);
    expect(await owner.auditEvent.count({ where: { userId: compras.id, action: { startsWith: 'tasas.' } } })).toBe(before);
    expect(await stored()).toHaveLength(1);
  });

  it('si ese día ya tiene tasa, propone corregirla', async () => {
    const res = await propose(ana, { date: '2026-12-01', rate: '416.5', source: { type: 'web', url: 'https://tasas.example/hoy', date: '2026-12-01' } });
    expect(res.body.waitsFor).toBe('requester');
    expect(res.body.summary).toBe(
      `Corregir la tasa de ese día: 1 USD = 416.50 CUP · Serie: ${NAME} (${SERIES}) · Fecha: 2026-12-01 · Tasa anterior: 1 USD = 415 CUP, del 2026-12-01 · Fuente, según el asistente: https://tasas.example/hoy, del 2026-12-01`,
    );
    await confirm(ana, res.body.id);
    expect(await stored()).toEqual(['USD→CUP 416.5000 2026-12-01']);
    const [e] = await owner.auditEvent.findMany({ where: { proposalId: res.body.id, action: { startsWith: 'tasas.' } } });
    expect(e).toMatchObject({ action: 'tasas.corregir', before: { rate: '415.0000' }, after: { rate: '416.5000' } });
  });

  it('sin tasa anterior lo dice', async () => {
    const res = await propose(ana, { from: 'eur', rate: '450.1234' });
    expect(res.body.summary).toContain('1 EUR = 450.1234 CUP');
    expect(res.body.summary).toContain('Tasa anterior: ninguna');
    await confirm(ana, res.body.id);
    expect(await stored()).toContain('EUR→CUP 450.1234 2026-12-10');
  });

  it('si la tasa anterior cambió entre proponer y confirmar, no guarda nada y lo dice', async () => {
    const changes: (() => Promise<unknown>)[] = [
      () => owner.exchangeRate.updateMany({ where: { seriesId }, data: { rate: '417' } }),
      () => owner.exchangeRate.create({ data: { seriesId, from: 'USD', to: 'CUP', date: new Date('2026-12-05T00:00:00Z'), rate: '415' } }),
      () => owner.exchangeRate.create({ data: { seriesId, from: 'USD', to: 'CUP', date: new Date('2026-12-10T00:00:00Z'), rate: '419' } }),
    ];
    for (const change of changes) {
      const { id } = (await propose(ana)).body;
      await change();
      const before = await stored();
      const done = await confirm(ana, id);
      expect(done.status).toBe('FAILED');
      expect(done.error).toMatch(/la tasa anterior cambió/i);
      expect(await stored()).toEqual(before);
      expect(await owner.auditEvent.count({ where: { proposalId: id, action: { startsWith: 'tasas.' } } })).toBe(0);
    }
  });

  it('dos propuestas iguales: la segunda no se guarda, tampoco si se confirman a la vez', async () => {
    const [a, b] = [(await propose(ana)).body.id, (await propose(ana)).body.id];
    const done = await Promise.all([confirm(ana, a), confirm(ana, b)]);
    expect(done.map((d) => d.status)).toEqual(expect.arrayContaining(['CONFIRMED', 'FAILED']));
    expect(await stored()).toHaveLength(2);
  });

  it('corregir una tasa en la pantalla espera a que acabe lo que se esté guardando en su serie', async () => {
    const row = await owner.exchangeRate.findFirstOrThrow({ where: { seriesId } });
    const pg = await createPg('owner');
    try {
      await pg.query('BEGIN');
      await pg.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`tasas:${seriesId}`]);
      const patch = as(ana).patch(`/fx/rates/${row.id}`).send({ rate: '417' }).then((r) => r.status);
      await vi.waitFor(async () => {
        const { rows } = await pg.query("SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
        expect(rows[0].n).toBe(1);
      }, { timeout: 4000, interval: 50 });
      await pg.query('COMMIT');
      expect(await patch).toBe(200);
    } finally {
      await pg.end();
    }
  });

  it('lo ambiguo, lo imposible y lo que no trae su fuente no llega a propuesta', async () => {
    const bad: [object, number, RegExp][] = [
      [{ rate: '1.234' }, 400, /1234.*1\.2340/],
      [{ rate: '1,234' }, 400, /1234.*1\.2340/],
      [{ rate: '420,5' }, 400, /punto/],
      [{ rate: 420 }, 400, /rate/],
      [{ rate: '0' }, 400, /mayor que 0/],
      [{ rate: '-420' }, 400, /rate/],
      [{ from: 'CUP' }, 400, /CUP/],
      [{ to: 'USD' }, 400, /to/],
      [{ source: undefined }, 400, /source/],
      [{ source: { type: 'memoria' } }, 400, /source/],
      [{ source: { type: 'web', url: 'https://tasas.example' } }, 400, /source/],
      [{ source: { type: 'web', url: 'javascript:alert(1)', date: '2026-12-01' } }, 400, /source/],
      [{ source: { type: 'web', url: 'https://yo:clave@tasas.example', date: '2026-12-01' } }, 400, /source/],
      [{ source: { type: 'web', url: 'https://tasas.example', date: '2062-12-01' } }, 400, /source/],
      [{ date: '2026-02-30' }, 400, /date/],
      [{ date: '2062-01-01' }, 422, /fuera de rango/],
      [{ seriesKey: 'NO-EXISTE' }, 422, /serie/],
      [{ date: '2026-12-01', rate: '415.00' }, 409, /ya es/],
    ];
    const count = await owner.actionProposal.count({ where: { userId: ana.id } });
    for (const [over, status, message] of bad) {
      const res = await propose(ana, over);
      expect([over, res.status]).toEqual([over, status]);
      expect(res.body.message).toMatch(message);
    }
    expect(await owner.actionProposal.count({ where: { userId: ana.id } })).toBe(count);
    // 1.2340 no es ambiguo: son cuatro decimales.
    expect((await propose(ana, { rate: '1.2340' })).body.summary).toContain('1 USD = 1.2340 CUP');
  });

  it('Ventas no la puede proponer; Compras la propone pero no la confirma; otra empresa no toca las tasas comunes', async () => {
    expect((await propose(ventas)).status).toBe(403);
    const { id } = (await propose(compras)).body;
    await as(compras).post(`/assistant/proposals/${id}/confirm`).expect(403);
    const other = await propose(dora);
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe('FX_PRINCIPAL_ONLY');
    expect(await stored()).toHaveLength(1);
  });

  it('la tool de proponer solo la ve quien puede poner tasas', async () => {
    const tools = async (p: Person) => {
      const { scopes } = (await as(p).get('/assistant/scopes').expect(200)).body as { scopes: { key: string; tools: string[] }[] };
      return scopes.find((x) => x.key === 'rates')!.tools;
    };
    expect(await tools(compras)).toEqual(expect.arrayContaining(['list_rate_series', 'get_rate', 'convert_amount', 'propose_rate']));
    const read = await tools(ventas);
    expect(read).toContain('convert_amount');
    expect(read).not.toContain('propose_rate');
  });

  it('las escrituras de /fx siguen cerradas al asistente, aunque actúe por la Dueña', async () => {
    const bot = await agent(ana);
    const row = await owner.exchangeRate.findFirstOrThrow({ where: { seriesId } });
    const { id } = (await propose(ana)).body;
    for (const res of [
      await bot.post('/fx/rates').send({ seriesKey: SERIES, from: 'USD', to: 'CUP', date: '2026-12-10', rate: '420' }),
      await bot.patch(`/fx/rates/${row.id}`).send({ rate: '420' }),
      await bot.put('/fx/usage/MERCADO').send({ seriesKey: SERIES }),
      await bot.post(`/assistant/proposals/${id}/confirm`),
    ]) expect(res.status).toBe(403);
    expect(await stored()).toEqual(['USD→CUP 415.0000 2026-12-01']);
  });
});
