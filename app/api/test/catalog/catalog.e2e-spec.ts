// Catálogo contra Postgres real y la API completa, conectada como chismoso_api:
// permisos por rol, productos maestros con los atributos de su mercado, SKU
// aislados por empresa, categorías, importación de Excel y auditoría.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import type { RequestCtx } from '../../src/core/context/request-context.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { ProductsService } from '../../src/modules/catalog/products.service.js';
import { buildOpenApi } from '../../src/openapi.js';
import { cleanupTenants, cleanupUsers, createOwnerPrisma, createPg } from '../db/helpers.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from '../auth/helpers.js';
import { agentSession } from '../helpers/agent-session.js';
import { buildConsumiblesWorkbook, buildListadoWorkbook } from '../fixtures/catalog-xlsx.js';
import { rawRow, rawXlsx } from '../fixtures/raw-xlsx.js';

const TAG = `s3a${randomUUID().slice(0, 6)}`;
type Role = 'dueno' | 'compras' | 'ventas' | 'solo-lectura';

describe('Catálogo (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  const tenants: string[] = [];
  const emails: string[] = [];
  const principalUsers: string[] = [];
  let principal: string;
  let clientA: string;
  let clientB: string;
  // Cookies de sesión.
  let principalOwner: string;
  let principalCompras: string;
  let principalComprasId: string;
  let comprasA: string;
  let duenoA: string;
  let comprasB: string;
  let paneles: string;

  const http = () => webClient(app);
  const as = (r: request.Test, cookie: string, tenant: string) => r.set('Cookie', cookie).set('X-Tenant-Id', tenant);
  const upload = (cookie: string, tenant: string, file: Buffer, name = 'archivo.xlsx') =>
    as(http().post('/products/import/preview'), cookie, tenant).attach('file', file, name);
  const commit = (cookie: string, tenant: string, previewId: string) => as(http().post('/products/import/commit'), cookie, tenant).send({ previewId });

  async function member(tenantId: string, role: Role) {
    const m = await createMember(owner, tenantId, await templateRoleId(owner, role));
    if (tenantId === principal) principalUsers.push(m.id);
    else emails.push(m.email);
    return m.id;
  }

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    // La base solo admite una empresa principal: se usa la que ya existe.
    principal = (await owner.tenant.findFirstOrThrow({ where: { isPrincipal: true } })).id;
    clientA = (await createTenant(owner, 'CatA')).id;
    clientB = (await createTenant(owner, 'CatB')).id;
    tenants.push(clientA, clientB);
    principalOwner = await sessionCookie(await member(principal, 'dueno'));
    principalComprasId = await member(principal, 'compras');
    principalCompras = await sessionCookie(principalComprasId);
    comprasA = await sessionCookie(await member(clientA, 'compras'));
    duenoA = await sessionCookie(await member(clientA, 'dueno'));
    comprasB = await sessionCookie(await member(clientB, 'compras'));
    paneles = (await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } })).id;
  });

  afterAll(async () => {
    if (owner) {
      await cleanupTenants(tenants, emails);
      await owner.tenantProduct.deleteMany({ where: { sku: { startsWith: TAG } } });
      await owner.masterProduct.deleteMany({ where: { brand: { startsWith: TAG } } });
      await owner.category.deleteMany({ where: { path: { contains: TAG } } });
      await owner.market.deleteMany({ where: { key: { startsWith: TAG } } });
      await cleanupUsers(principalUsers);
      await owner.$disconnect();
    }
    await app?.close();
  });

  const newMaster = (extra: Record<string, unknown> = {}) => ({
    categoryId: paneles,
    brand: `${TAG}-Solaris`,
    model: `SX-${randomUUID().slice(0, 8)}`,
    aliases: [`Panel ${TAG} 550`],
    attributes: { potencia_w: 550, tecnologia: 'mono' },
    ...extra,
  });
  const createMaster = async (extra: Record<string, unknown> = {}) =>
    (await as(http().post('/master-products'), principalCompras, principal).send(newMaster(extra)).expect(201)).body;

  // ---------- Permisos ----------
  const WRITES: [string, () => request.Test][] = [
    ['POST /categories', () => http().post('/categories').send({ marketKey: 'energia', name: `${TAG} intrusa` })],
    ['PATCH /categories', () => http().patch(`/categories/${paneles}`).send({ name: 'Cambiada' })],
    ['DELETE /categories', () => http().delete(`/categories/${paneles}`)],
    ['POST /master-products', () => http().post('/master-products').send(newMaster())],
    ['PATCH /master-products', () => http().patch(`/master-products/${randomUUID()}`).send({ archived: true })],
    ['POST /products', () => http().post('/products').send({ sku: `${TAG}-X`, name: 'x' })],
    ['PATCH /products', () => http().patch(`/products/${randomUUID()}`).send({ name: 'x' })],
    ['DELETE /products', () => http().delete(`/products/${randomUUID()}`)],
    ['POST /products/import/preview', () => http().post('/products/import/preview')],
    ['POST /products/import/commit', () => http().post('/products/import/commit').send({ previewId: randomUUID() })],
    ['PATCH /markets', () => http().patch('/markets/energia').send({ name: 'Cambiado' })],
  ];

  it('REQ-097: Compras crea categorías y productos maestros, pero no los cambia ni los archiva', async () => {
    const cat = await as(http().post('/categories'), principalCompras, principal).send({ marketKey: 'energia', name: `${TAG} Solo crear` }).expect(201);
    const master = await createMaster();
    const attempts = [
      http().patch(`/categories/${cat.body.id}`).send({ name: `${TAG} Cambiada` }),
      http().delete(`/categories/${cat.body.id}`),
      http().patch(`/master-products/${master.id}`).send({ model: `${TAG}-cambiado` }),
      http().patch(`/master-products/${master.id}`).send({ archived: true }),
    ];
    for (const attempt of attempts) expect((await as(attempt, principalCompras, principal).expect(403)).body.error.code).toBe('FORBIDDEN');
    const after = await as(http().get(`/master-products/${master.id}`), principalCompras, principal).expect(200);
    expect(after.body).toMatchObject({ model: master.model });

    // Crear con el nombre de una archivada la recupera: eso tampoco es cosa de Compras.
    await as(http().delete(`/categories/${cat.body.id}`), principalOwner, principal).expect(200);
    const again = { marketKey: 'energia', name: `${TAG} Solo crear` };
    expect((await as(http().post('/categories'), principalCompras, principal).send(again).expect(409)).body.error.code).toBe('CATEGORY_ARCHIVED');
    expect((await as(http().post('/categories'), principalOwner, principal).send(again).expect(201)).body.id).toBe(cat.body.id);
  });

  it('REQ-099: Compras da de alta la categoría, la marca y el producto con sus atributos; no cambia los mercados', async () => {
    const cat = await as(http().post('/categories'), principalCompras, principal).send({ marketKey: 'energia', name: `${TAG} Compras` }).expect(201);
    const master = await createMaster({ categoryId: cat.body.id });
    const product = await as(http().post('/products'), principalCompras, principal).send({ sku: `${TAG}-C1`, name: 'Panel propio', masterProductId: master.id }).expect(201);
    expect(product.body.master).toMatchObject({ brand: `${TAG}-Solaris`, categoryPath: cat.body.path, comparableQty: '550.0000' });
    const market = await as(http().patch('/markets/energia'), principalCompras, principal).send({ name: 'Cambiado' }).expect(403);
    expect(market.body.error.code).toBe('FORBIDDEN');
  });

  it('Ventas y Solo lectura consultan el catálogo y no escriben nada', async () => {
    for (const role of ['ventas', 'solo-lectura'] as const) {
      const cookie = await sessionCookie(await member(principal, role));
      for (const path of ['/markets', '/markets/energia', '/categories', '/master-products', '/products']) await as(http().get(path), cookie, principal).expect(200);
      for (const [op, write] of WRITES) {
        const res = await as(write(), cookie, principal);
        expect({ op, role, status: res.status, code: res.body.error?.code }).toEqual({ op, role, status: 403, code: 'FORBIDDEN' });
      }
    }
  });

  it('el plugin lee, pero no escribe ni actuando por un Dueño: sus cambios pasan por una propuesta', async () => {
    const { headers } = await agentSession(owner, { id: await member(principal, 'dueno') }, principal);
    const plugin = (r: request.Test) => r.set(headers);
    for (const path of ['/markets', '/categories', '/master-products', '/products']) await plugin(http().get(path)).expect(200);
    for (const [op, write] of WRITES) {
      const res = await plugin(write());
      expect({ op, status: res.status, code: res.body.error?.code }).toEqual({ op, status: 403, code: 'WEB_ONLY' });
    }
  });

  it('otra empresa lleva sus SKU, pero no toca el catálogo común ni siquiera con su Dueño', async () => {
    const common = WRITES.filter(([op]) => /categories|master|markets/.test(op));
    expect(common).toHaveLength(6);
    for (const [op, write] of common) {
      const res = await as(write(), duenoA, clientA);
      expect({ op, status: res.status, code: res.body.error.code }).toEqual({ op, status: 403, code: 'PRINCIPAL_ONLY' });
    }
    expect((await owner.market.findUniqueOrThrow({ where: { key: 'energia' } })).name).toBe('Energía');
    await as(http().post('/products'), comprasA, clientA).send({ sku: `${TAG}-A1`, name: 'SKU de A', stockOnHand: '3.5' }).expect(201);
    const list = await as(http().get('/products'), comprasA, clientA).expect(200);
    expect(list.body.items).toEqual([expect.objectContaining({ sku: `${TAG}-A1`, stockOnHand: '3.5000', master: null })]);
  });

  it('con la sesión de A no se ven ni se tocan los SKU de B', async () => {
    const b = await as(http().post('/products'), comprasB, clientB).send({ sku: `${TAG}-B1`, name: 'SKU secreto de B' }).expect(201);
    const list = await as(http().get('/products'), comprasA, clientA).query({ q: 'secreto' }).expect(200);
    expect(list.body.total).toBe(0);
    await as(http().get(`/products/${b.body.id}`), comprasA, clientA).expect(404);
    await as(http().patch(`/products/${b.body.id}`), comprasA, clientA).send({ name: 'robado' }).expect(404);
    await as(http().delete(`/products/${b.body.id}`), comprasA, clientA).expect(404);
    await as(http().get('/products'), comprasA, clientB).expect(403);
    expect((await owner.tenantProduct.findUniqueOrThrow({ where: { id: b.body.id } })).name).toBe('SKU secreto de B');
  });

  it('defensa en la base: chismoso_api no escribe en el maestro sin SET ROLE, ni con SET ROLE desde un tenant que no es el principal', async () => {
    await createMaster();
    const pg = await createPg('runtime');
    try {
      await expect(pg.query(`UPDATE master_product SET model = model WHERE brand LIKE '${TAG}%'`)).rejects.toThrow(/permission denied/);
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.tenant_id', $1, true)", [clientA]);
      await pg.query('SET LOCAL ROLE chismoso_global_admin');
      await expect(pg.query(`UPDATE master_product SET model = model WHERE brand LIKE '${TAG}%'`)).rejects.toThrow(/tenant principal/);
      await pg.query('ROLLBACK');
    } finally {
      await pg.end();
    }
  });

  // ---------- Mercados y productos maestros ----------
  it('mercados: lectura con atributos y medida; el esquema se valida al editarlo', async () => {
    const markets = await as(http().get('/markets'), comprasA, clientA).expect(200);
    expect(markets.body.map((m: { key: string }) => m.key)).toEqual(expect.arrayContaining(['energia', 'instalaciones', 'materiales', 'toners']));
    const toners = await as(http().get('/markets/toners'), comprasA, clientA).expect(200);
    expect(toners.body).toMatchObject({ comparableUnit: 'USD/página', attributeSchema: { 'x-comparable': 'paginas' } });
    const bad = await as(http().patch('/markets/toners'), principalOwner, principal)
      .send({ attributeSchema: { type: 'object', 'x-comparable': 'color', properties: { color: { type: 'string' } } } })
      .expect(422);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    await as(http().get('/markets/no-existe'), comprasA, clientA).expect(404);
    await as(http().get('/markets/a%00b'), comprasA, clientA).expect(404);
  });

  it('REQ-046: un mercado nuevo funciona sin tocar código y, al cambiar su medida, se recalculan sus productos', async () => {
    const attributeSchema = { type: 'object', 'x-comparable': 'litros', properties: { litros: { type: 'number' }, kilos: { type: 'number' } } };
    const market = await owner.market.create({ data: { key: `${TAG}m`, name: `Mercado ${TAG}`, comparableUnit: 'USD/l', attributeSchema } });
    const cat = await as(http().post('/categories'), principalCompras, principal).send({ marketKey: market.key, name: 'Bidones' }).expect(201);
    const master = await createMaster({ categoryId: cat.body.id, attributes: { litros: 20, kilos: 18.5 } });
    expect(master.comparableQty).toBe('20.0000');
    await as(http().patch(`/markets/${market.key}`), principalOwner, principal)
      .send({ comparableUnit: 'USD/kg', attributeSchema: { ...attributeSchema, 'x-comparable': 'kilos' } })
      .expect(200);
    const after = await as(http().get(`/master-products/${master.id}`), principalCompras, principal).expect(200);
    expect(after.body).toMatchObject({ comparableQty: '18.5000', comparableUnit: 'USD/kg' });
  });

  it('un maestro de energía con potencia_w=550 tiene cantidad comparable 550 y se encuentra por alias y por atributo', async () => {
    const alias = `Placa ${randomUUID().slice(0, 8)}`;
    const master = await createMaster({ aliases: [alias] });
    expect(master).toMatchObject({ comparableQty: '550.0000', comparableUnit: 'USD/W', market: { key: 'energia' }, category: { path: 'energia/paneles' } });
    const find = async (query: Record<string, string>) => (await as(http().get('/master-products'), comprasA, clientA).query(query).expect(200)).body;
    expect((await find({ q: alias.toUpperCase() })).items.map((p: { id: string }) => p.id)).toEqual([master.id]);
    expect((await find({ q: alias, attr: 'potencia_w:550', market: 'energia' })).total).toBe(1);
    expect((await find({ q: alias, attr: 'potencia_w:400' })).total).toBe(0);
    expect((await find({ q: alias, market: 'toners' })).total).toBe(0);
    await as(http().get('/master-products'), comprasA, clientA).query({ q: 'a\u0000b' }).expect(422);
  });

  it('una batería se mide por kWh en el modelo, en la lista y en el producto propio; sin capacidad, null (RULE-025)', async () => {
    const categoryId = (await owner.category.findUniqueOrThrow({ where: { path: 'energia/baterias' } })).id;
    const word = `bat${randomUUID().slice(0, 8)}`;
    const battery = await createMaster({ categoryId, aliases: [word], attributes: { potencia_w: 2500, capacidad_kwh: 5.12 } });
    const unknown = await createMaster({ categoryId, attributes: { potencia_w: 2500 } });
    const kwh = { comparableQty: '5.1200', comparableUnit: 'USD/kWh' };
    expect(battery).toMatchObject(kwh);
    expect(unknown).toMatchObject({ comparableQty: null, comparableUnit: 'USD/kWh' });
    const list = await as(http().get('/master-products'), comprasA, clientA).query({ q: word }).expect(200);
    expect(list.body.items).toMatchObject([kwh]);
    const product = await as(http().post('/products'), principalCompras, principal).send({ sku: `${TAG}-${word}`, name: 'Batería propia', masterProductId: battery.id }).expect(201);
    expect(product.body.master).toMatchObject(kwh);
    // Lo guardado no cambia: sigue saliendo del esquema del mercado.
    expect((await owner.masterProduct.findUniqueOrThrow({ where: { id: battery.id } })).comparableQty?.toFixed(0)).toBe('2500');
  });

  it('búsqueda por texto paginada con el total exacto', async () => {
    const word = `pag${randomUUID().slice(0, 8)}`;
    for (let i = 0; i < 3; i++) await createMaster({ aliases: [`${word} ${i}`] });
    const page = async (query: Record<string, unknown>) => (await as(http().get('/master-products'), comprasA, clientA).query({ q: word, ...query }).expect(200)).body;
    const [p1, p2] = [await page({ pageSize: 2, page: 1 }), await page({ pageSize: 2, page: 2 })];
    expect([p1.total, p1.items.length, p2.total, p2.items.length]).toEqual([3, 2, 3, 1]);
    expect(new Set([...p1.items, ...p2.items].map((m: { id: string }) => m.id)).size).toBe(3);
    expect((await page({ category: paneles, attr: 'potencia_w:550' })).total).toBe(3);
  });

  it('atributos fuera del esquema del mercado -> 422 con el campo que falla', async () => {
    const res = await as(http().post('/master-products'), principalCompras, principal)
      .send(newMaster({ attributes: { potencia_w: 'mucha', color: 'rojo' } }))
      .expect(422);
    expect(res.body.error.code).toBe('ATTRIBUTES_INVALID');
    expect(Object.keys(res.body.error.details.fieldErrors).sort()).toEqual(['attributes.color', 'attributes.potencia_w']);
  });

  it('marca y modelo no se repiten aunque cambien las mayúsculas, y «_» no vale por cualquier letra', async () => {
    const a = await createMaster({ model: `M_1${TAG}` });
    const dup = await as(http().post('/master-products'), principalCompras, principal).send(newMaster({ model: a.model.toUpperCase(), brand: a.brand.toUpperCase() })).expect(409);
    expect(dup.body.error).toMatchObject({ code: 'MASTER_EXISTS', details: { masterProductId: a.id, archived: false } });
    await createMaster({ model: `MX1${TAG}` });
    await as(http().patch(`/master-products/${a.id}`), principalOwner, principal).send({ model: `m_1${TAG}` }).expect(200);
  });

  it('la búsqueda por marca, modelo y alias puede usar el índice de trigramas', async () => {
    const pg = await createPg('owner');
    try {
      await pg.query('BEGIN');
      await pg.query('SET LOCAL enable_seqscan = off');
      const { rows } = await pg.query<{ 'QUERY PLAN': string }>(
        "EXPLAIN SELECT id FROM master_product WHERE public.catalog_search_text(brand, model, aliases) LIKE '%solaris%' AND public.catalog_search_text(brand, model, aliases) LIKE '%550%'",
      );
      expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('master_product_search_trgm_idx');
      await pg.query('ROLLBACK');
    } finally {
      await pg.end();
    }
  });

  // ---------- Categorías ----------
  it('una categoría con productos no se archiva (409); una vacía se archiva, deja de verse y se recupera al crearla de nuevo', async () => {
    const post = (body: Record<string, unknown>) => as(http().post('/categories'), principalOwner, principal).send({ marketKey: 'energia', ...body });
    const parent = await post({ name: `${TAG} Padre` }).expect(201);
    const child = await post({ parentId: parent.body.id, name: 'Hija' }).expect(201);
    expect(child.body).toMatchObject({ path: `energia/${TAG}-padre/hija`, depth: 1, parentId: parent.body.id });
    const master = await createMaster({ categoryId: child.body.id });
    const blocked = await as(http().delete(`/categories/${parent.body.id}`), principalOwner, principal).expect(409);
    expect(blocked.body.error.code).toBe('CATEGORY_HAS_PRODUCTS');
    const empty = await post({ name: `${TAG} Vacía` }).expect(201);
    await as(http().patch(`/categories/${empty.body.id}`), principalOwner, principal).send({ name: `${TAG} Vacía renombrada` }).expect(200);
    await as(http().delete(`/categories/${empty.body.id}`), principalOwner, principal).expect(200);
    const tree = await as(http().get('/categories'), comprasA, clientA).query({ market: 'energia' }).expect(200);
    const ids = tree.body.map((c: { id: string }) => c.id);
    expect(ids).toContain(parent.body.id);
    expect(ids).not.toContain(empty.body.id);
    expect(tree.body.find((c: { id: string }) => c.id === child.body.id).productCount).toBe(1);
    expect((await post({ name: `${TAG} Vacía` }).expect(201)).body.id).toBe(empty.body.id);
    // Un maestro archivado no vuelve a una categoría que ya no existe.
    await as(http().patch(`/master-products/${master.id}`), principalOwner, principal).send({ archived: true }).expect(200);
    await as(http().delete(`/categories/${parent.body.id}`), principalOwner, principal).expect(200);
    const back = await as(http().patch(`/master-products/${master.id}`), principalOwner, principal).send({ archived: false }).expect(422);
    expect(back.body.error.code).toBe('CATEGORY_INVALID');
  });

  /** Otra transacción que cambia el catálogo común y no termina hasta `finish`. */
  async function otherWriter(change: (query: (sql: string, values: unknown[]) => Promise<unknown>) => Promise<unknown>) {
    const pg = await createPg('owner');
    await pg.query('BEGIN');
    await pg.query("SELECT set_config('app.tenant_id', $1, true)", [principal]);
    await pg.query("SELECT pg_advisory_xact_lock(hashtextextended('catalogo:comun', 0))");
    await change((sql, values) => pg.query(sql, values));
    return async () => {
      await pg.query('COMMIT');
      await pg.end();
    };
  }
  /** Lanza la petición, le da tiempo a llegar a la base y termina la otra escritura. */
  async function crossed(call: request.Test, finish: () => Promise<void>) {
    const [res] = await Promise.all([call.then((r) => r), new Promise((resolve) => setTimeout(resolve, 600)).then(finish)]);
    return res;
  }

  it('dos cambios que se cruzan en un maestro: quien cambia los alias no deshace la marca del otro', async () => {
    const master = await createMaster();
    const brand = `${TAG}-Renombrada`;
    const finish = await otherWriter((query) => query('UPDATE master_product SET brand = $1 WHERE id = $2', [brand, master.id]));
    const res = await crossed(as(http().patch(`/master-products/${master.id}`), principalOwner, principal).send({ aliases: ['Nuevo'] }), finish);
    expect(res.body).toMatchObject({ brand, model: master.model, aliases: ['Nuevo'] });
    // El «antes» de la auditoría es el que había al escribir, no el de antes de esperar.
    const event = await owner.auditEvent.findFirstOrThrow({ where: { action: 'catalogo.maestro.editar', entityId: master.id }, orderBy: { occurredAt: 'desc' } });
    expect(event.before).toMatchObject({ brand });
  });

  it('una categoría no se archiva mientras otra persona le añade un maestro', async () => {
    const cat = await as(http().post('/categories'), principalCompras, principal).send({ marketKey: 'energia', name: `${TAG} Carrera` }).expect(201);
    const finish = await otherWriter((query) =>
      query("INSERT INTO master_product (id, category_id, brand, model, attributes, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Carrera', '{}', now())", [cat.body.id, `${TAG}-Solaris`]),
    );
    const res = await crossed(as(http().delete(`/categories/${cat.body.id}`), principalOwner, principal), finish);
    expect({ status: res.status, code: res.body.error?.code }).toEqual({ status: 409, code: 'CATEGORY_HAS_PRODUCTS' });
  });

  it('dos hermanas no se llaman igual, ni al renombrar ni al crear, y el aviso dice la verdad', async () => {
    const post = (name: string, extra = {}) => as(http().post('/categories'), principalCompras, principal).send({ marketKey: 'energia', name, ...extra });
    const rename = (id: string, name: string) => as(http().patch(`/categories/${id}`), principalOwner, principal).send({ name });
    const a = (await post(`${TAG} Uno`).expect(201)).body;
    const b = (await post(`${TAG} Dos`).expect(201)).body;
    expect((await rename(b.id, `${TAG} UNO`).expect(409)).body.error.code).toBe('CATEGORY_EXISTS');
    await rename(a.id, `${TAG} uno`).expect(200);
    await rename(a.id, `${TAG} Tres`).expect(200);
    await post(`${TAG} tres`).expect(409);
    // El nombre «Uno» ya está libre, pero su ruta la conserva la que ahora es «Tres».
    const taken = await post(`${TAG} Uno`).expect(409);
    expect(taken.body.error.message).toContain(`${TAG} Tres`);
    await post(`${TAG} Uno`, { slug: `${TAG}-uno-2` }).expect(201);
    // En otro nivel el nombre se puede repetir.
    await post(`${TAG} Tres`, { parentId: b.id }).expect(201);
  });

  // ---------- Productos ----------
  it('producto: enlazar con un maestro, SKU repetido (409), editar, archivar y recuperar', async () => {
    const master = await createMaster({ attributes: { potencia_w: 400 } });
    const patch = (id: string, body: Record<string, unknown>) => as(http().patch(`/products/${id}`), comprasA, clientA).send(body);
    const post = (body: Record<string, unknown>) => as(http().post('/products'), comprasA, clientA).send(body);
    const created = (await post({ sku: `${TAG}-A2`, name: 'Panel', masterProductId: master.id }).expect(201)).body;
    expect(created.master).toMatchObject({ id: master.id, comparableQty: '400.0000', marketKey: 'energia' });
    const dup = await post({ sku: `${TAG}-a2`, name: 'Otro' }).expect(409);
    expect(dup.body.error).toMatchObject({ code: 'SKU_EXISTS', details: { productId: created.id, archived: false } });
    await post({ sku: `${TAG}-A3`, name: 'x', stockOnHand: '1.23456' }).expect(422);
    await post({ sku: `${TAG}-A3`, name: 'a\u0000b' }).expect(422);
    expect((await post({ sku: `${TAG}-A3`, name: 'x', masterProductId: randomUUID() }).expect(422)).body.error.code).toBe('MASTER_INVALID');
    // Con su maestro archivado, el producto se sigue pudiendo editar sin soltarlo.
    await as(http().patch(`/master-products/${master.id}`), principalOwner, principal).send({ archived: true }).expect(200);
    await patch(created.id, { name: 'Panel 400', masterProductId: master.id }).expect(200);
    expect((await patch(created.id, { stockOnHand: '7', masterProductId: null }).expect(200)).body).toMatchObject({ stockOnHand: '7.0000', master: null });
    await as(http().delete(`/products/${created.id}`), comprasA, clientA).expect(200);
    expect((await as(http().get(`/products/${created.id}`), comprasA, clientA).expect(200)).body.archivedAt).not.toBeNull();
    const total = async () => (await as(http().get('/products'), comprasA, clientA).query({ q: `${TAG}-A2` }).expect(200)).body.total;
    expect(await total()).toBe(0);
    expect((await post({ sku: `${TAG}-A2`, name: 'Otro' }).expect(409)).body.error.details).toEqual({ productId: created.id, archived: true });
    await patch(created.id, { name: 'x' }).expect(404);
    expect((await patch(created.id, { archived: false }).expect(200)).body.archivedAt).toBeNull();
    expect(await total()).toBe(1);
  });

  it('el mismo SKU creado dos veces a la vez queda una sola vez, aunque cambien las mayúsculas', async () => {
    const res = await Promise.all(
      ['dup', 'DUP', 'Dup', 'dUP'].map((s) => as(http().post('/products'), comprasA, clientA).send({ sku: `${TAG}-${s}`, name: 'Repetido' })),
    );
    expect(res.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409, 409, 409]);
  });

  it('un espacio invisible no hace otro SKU', async () => {
    const post = (sku: string) => as(http().post('/products'), comprasA, clientA).send({ sku, name: 'Invisible' });
    const created = await post(`\u200B${TAG}-I\u200B1`).expect(201);
    expect(created.body.sku).toBe(`${TAG}-I1`);
    await post(`${TAG}-I1`).expect(409);
    await post('\u200B').expect(422);
  });

  it('ProductsService.search encuentra por palabras sueltas de SKU, nombre, marca o modelo, y por mercado y categoría', async () => {
    const word = randomUUID().slice(0, 8);
    const master = await createMaster({ model: `Zeta ${word}` });
    await as(http().post('/products'), principalCompras, principal).send({ sku: `${TAG}-S_1`, name: `Kit solar ${word}`, masterProductId: master.id }).expect(201);
    const products = app.get(ProductsService);
    const ctx = { userId: principalComprasId, tenantId: principal } as RequestCtx;
    const skus = async (q: Parameters<ProductsService['search']>[1]) => (await products.search(ctx, q)).items.map((p) => p.sku);
    expect(await skus({ q: `${word} kit` })).toEqual([`${TAG}-S_1`]);
    expect(await skus({ q: `zeta ${TAG}-solaris ${word}` })).toEqual([`${TAG}-S_1`]);
    expect(await skus({ q: `${TAG}-s_1`, market: 'energia', category: paneles })).toEqual([`${TAG}-S_1`]);
    expect(await skus({ q: word, market: 'toners' })).toEqual([]);
    // «_» y «%» se buscan tal cual.
    expect(await skus({ q: `${TAG}_S_1` })).toEqual([]);
    expect(await products.search(ctx, { q: word })).toMatchObject({ total: 1, page: 1, pageSize: 25 });
  });

  // ---------- Importación ----------
  it('el Excel da una vista previa con errores por fila, al confirmar crea las válidas y repetirlo no duplica nada', async () => {
    const master = await createMaster({ aliases: ['Solaris SX-550'] });
    const preview = await upload(comprasA, clientA, await buildListadoWorkbook()).expect(201);
    expect(preview.body).toMatchObject({ sheet: 'Tienda Demo', headerRow: 6, total: 9, valid: 6, invalid: 3 });
    // Las columnas que no conoce no salen por ningún lado.
    expect(JSON.stringify(preview.body)).not.toMatch(/nota-que-no-se-importa|-WEB/);
    const rows = preview.body.rows as { row: number; sku: string; errors: string[]; match: { masterProductId: string } | null }[];
    expect(rows.find((r) => r.row === 12)?.errors).toEqual(['SKU repetido en el archivo (fila 11)']);
    expect(rows.find((r) => r.sku === 'DEM002')?.match).toMatchObject({ masterProductId: master.id, by: 'alias' });
    // La vista previa no guarda productos.
    expect(await owner.tenantProduct.count({ where: { tenantId: clientA, sku: { startsWith: 'DEM' } } })).toBe(0);

    const done = await commit(comprasA, clientA, preview.body.previewId).expect(201);
    expect(done.body).toEqual({ created: 6, matched: 1, skipped: 3 });
    const list = await as(http().get('/products'), comprasA, clientA).query({ q: 'DEM0', pageSize: 50 }).expect(200);
    expect(list.body.items.map((p: { sku: string }) => p.sku)).toEqual(['DEM001', 'DEM002', 'DEM003', 'DEM004', 'DEM005', 'DEM006']);
    expect(list.body.items.find((p: { sku: string }) => p.sku === 'DEM002').master.id).toBe(master.id);
    // La misma vista previa no se confirma dos veces.
    await commit(comprasA, clientA, preview.body.previewId).expect(404);
    // El mismo archivo otra vez, y el mismo con los SKU en minúsculas.
    const lower = await buildListadoWorkbook([['Panel', 'dem001', null, 1], ['Inversor', 'Dem004', null, 1]]);
    for (const file of [await buildListadoWorkbook(), lower]) {
      const again = await upload(comprasA, clientA, file).expect(201);
      expect(again.body.valid).toBe(0);
      expect(again.body.rows[0].errors).toContain('El SKU ya existe en tu catálogo');
      expect((await commit(comprasA, clientA, again.body.previewId).expect(422)).body.error.code).toBe('IMPORT_EMPTY');
    }
    expect(await owner.tenantProduct.count({ where: { tenantId: clientA, sku: { startsWith: 'dem', mode: 'insensitive' } } })).toBe(6);
  });

  it('confirmar dos veces a la vez la misma vista previa importa una sola vez', async () => {
    const file = rawXlsx(rawRow(1, 'Nombre', 'SKU') + [2, 3, 4].map((r) => rawRow(r, `Doble ${r}`, `${TAG}-DOBLE${r}`)).join(''));
    const preview = await upload(comprasA, clientA, file).expect(201);
    const res = await Promise.all([1, 2, 3].map(() => commit(comprasA, clientA, preview.body.previewId)));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of res.filter((x) => x.status !== 201)) expect([404, 409]).toContain(r.status);
    expect(await owner.tenantProduct.count({ where: { tenantId: clientA, sku: { startsWith: `${TAG}-DOBLE` } } })).toBe(3);
  });

  it('si al confirmar algún SKU ya existe, no se importa nada', async () => {
    const preview = await upload(comprasB, clientB, await buildConsumiblesWorkbook()).expect(201);
    expect(preview.body.valid).toBe(4);
    // Alguien crea uno de esos SKU entre la vista previa y la confirmación.
    await owner.tenantProduct.create({ data: { tenantId: clientB, sku: preview.body.rows[2].sku.toLowerCase(), name: 'Creado en paralelo' } });
    const res = await commit(comprasB, clientB, preview.body.previewId).expect(409);
    expect(res.body.error.code).toBe('IMPORT_CONFLICT');
    expect(res.body.error.message).toMatch(/SKU/);
    expect(res.body.error.message).not.toMatch(/maestro/);
    const skus = preview.body.rows.map((r: { sku: string }) => r.sku);
    expect(await owner.tenantProduct.count({ where: { tenantId: clientB, sku: { in: skus, mode: 'insensitive' } } })).toBe(1);
  });

  it('un maestro archivado entre la vista previa y la confirmación no se enlaza', async () => {
    const master = await createMaster({ aliases: ['Demo 85X'] });
    const preview = await upload(comprasA, clientA, await buildConsumiblesWorkbook()).expect(201);
    expect(preview.body.rows.some((r: { match: { masterProductId: string } | null }) => r.match?.masterProductId === master.id)).toBe(true);
    await as(http().patch(`/master-products/${master.id}`), principalOwner, principal).send({ archived: true }).expect(200);
    expect((await commit(comprasA, clientA, preview.body.previewId).expect(201)).body.matched).toBe(0);
  });

  it('otra persona u otra empresa no confirman la vista previa', async () => {
    const preview = await upload(comprasA, clientA, rawXlsx(rawRow(1, 'Nombre', 'SKU') + rawRow(2, 'Ajeno', `${TAG}-Z`))).expect(201);
    await commit(comprasB, clientB, preview.body.previewId).expect(404);
    await commit(duenoA, clientA, preview.body.previewId).expect(404);
  });

  it('solo .xlsx y como mucho 5 MB, con el motivo en español', async () => {
    const cases: [request.Test, number, string, RegExp][] = [
      [upload(comprasA, clientA, Buffer.from('a;b\n1;2'), 'datos.csv'), 422, 'IMPORT_INVALID_FILE', /Excel \.xlsx/],
      [upload(comprasA, clientA, Buffer.from('no es zip'), 'falso.xlsx'), 422, 'IMPORT_INVALID_FILE', /Excel \.xlsx/],
      [upload(comprasA, clientA, await buildListadoWorkbook(), 'macros.xlsm'), 422, 'IMPORT_INVALID_FILE', /Excel \.xlsx/],
      [upload(comprasA, clientA, Buffer.alloc(5 * 1024 * 1024 + 1, 0x50), 'grande.xlsx'), 413, 'PAYLOAD_TOO_LARGE', /supera 5 MB/],
      [as(http().post('/products/import/preview'), comprasA, clientA).attach('otro', Buffer.from('x'), 'x.xlsx'), 422, 'IMPORT_FILE_REQUIRED', /campo «file»/],
      [as(http().post('/products/import/preview'), comprasA, clientA), 422, 'IMPORT_FILE_REQUIRED', /campo «file»/],
    ];
    for (const [call, status, code, message] of cases) {
      const res = await call;
      expect({ status: res.status, code: res.body.error.code }).toEqual({ status, code });
      expect(res.body.error.message).toMatch(message);
    }
  });

  it('5.000 filas se previsualizan y se importan sin agotar la transacción', async () => {
    const file = rawXlsx(rawRow(1, 'Nombre', 'SKU') + Array.from({ length: 5000 }, (_, i) => rawRow(i + 2, `Volumen ${i}`, `${TAG}-V${i}`)).join(''));
    const preview = await upload(comprasB, clientB, file).expect(201);
    expect(preview.body.valid).toBe(5000);
    expect((await commit(comprasB, clientB, preview.body.previewId).expect(201)).body.created).toBe(5000);
  }, 30_000);

  // ---------- Contrato y auditoría ----------
  it('el contrato no tiene costos ni precios de compra', () => {
    const doc = buildOpenApi(app);
    const paths = Object.entries(doc.paths).filter(([p]) => /^\/(markets|categories|master-products|products)/.test(p) && p !== '/products/{masterId}/market');
    expect(paths.map(([p]) => p).sort()).toEqual([
      '/categories', '/categories/{id}', '/markets', '/markets/{key}', '/master-products', '/master-products/{id}',
      '/products', '/products/import/commit', '/products/import/preview', '/products/{id}',
    ]);
    expect(JSON.stringify(paths)).not.toMatch(/cost|price|precio|landed|supplier/i);
  });

  it('cada cambio deja su AuditEvent en la empresa que lo hizo, y los rechazados ninguno', async () => {
    const actions = async (tenantId: string) => new Set((await owner.auditEvent.findMany({ where: { tenantId }, select: { action: true } })).map((e) => e.action));
    const p = await actions(principal);
    for (const a of ['catalogo.maestro.crear', 'catalogo.maestro.editar', 'catalogo.categoria.crear', 'catalogo.categoria.editar', 'catalogo.categoria.archivar', 'catalogo.mercado.editar']) expect(p).toContain(a);
    const a = await actions(clientA);
    for (const x of ['catalogo.sku.crear', 'catalogo.sku.editar', 'catalogo.sku.archivar', 'catalogo.importar.vista_previa', 'catalogo.importar']) expect(a).toContain(x);
    const own = await createMaster();
    const created = await owner.auditEvent.findFirstOrThrow({ where: { tenantId: principal, action: 'catalogo.maestro.crear', entityId: own.id } });
    expect(created).toMatchObject({ entityType: 'master_product', before: null, userId: principalComprasId, origin: 'WEB' });
    expect(created.after).toMatchObject({ comparableQty: '550.0000' });
    expect([...a].some((x) => /maestro|categoria|mercado/.test(x))).toBe(false);
  });
});
