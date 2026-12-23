import { inspect } from 'node:util';
import * as sample from '../../../test/fixtures/tiodomin.samples.js';
import { fakeStore, type Handler, PASSWORD, reply, USER } from '../../../test/helpers/tiodomin-server.js';
import { createTioDominClient, type TioDominClientDeps } from './tiodomin.client.js';
import { readTioDominConfig } from './tiodomin.config.js';

const stores: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(stores.splice(0).map((s) => s.close()));
});

const account = { user: USER, password: PASSWORD };
async function setup(routes: Record<string, Handler> = {}, deps: TioDominClientDeps = {}, withAccount = true) {
  const store = await fakeStore(routes);
  stores.push(store);
  const client = createTioDominClient(
    { baseUrl: store.baseUrl, currency: 'USD', account: withAccount ? account : null },
    { sleep: async () => {}, ...deps },
  );
  return { store, client };
}
const products: Handler = (_, res) => reply(res, 200, sample.publicPage([sample.product(1)]));
const accountList: Handler = (_, res) => reply(res, 200, sample.accountPage([sample.accountProduct(1)]));

describe('cliente de TioDomin: lista cerrada', () => {
  it('usándolo entero, solo salen seis GET y el POST del login', async () => {
    const { store, client } = await setup({
      '/api/public/products': products,
      '/api/public/products/producto-1': (_, res) => reply(res, 200, sample.detail(1)),
      '/api/public/products_slugs': (_, res) => reply(res, 200, [{ loc: '/products/producto-1' }]),
      '/api/public/brands': (_, res) => reply(res, 200, sample.brands()),
      '/api/departments': (_, res) => reply(res, 200, sample.departments()),
      '/api/products': accountList,
    });
    expect(Object.keys(client).sort()).toEqual([
      'hasAccount',
      'listAccountProducts',
      'listBrands',
      'listDepartments',
      'listProducts',
      'listSlugs',
      'showProduct',
    ]);
    await client.listProducts(1);
    await client.showProduct('producto-1');
    await client.listSlugs();
    await client.listBrands();
    await client.listDepartments();
    await client.listAccountProducts(1);
    expect(store.paths()).toEqual([
      'GET /api/public/products',
      'GET /api/public/products/producto-1',
      'GET /api/public/products_slugs',
      'GET /api/public/brands',
      'GET /api/departments',
      'POST /api/login',
      'GET /api/products',
    ]);
    expect(store.requests[0].query).toEqual({ page: '1', perPage: '100' });
    // El token solo va en la consulta que lo necesita.
    expect(store.requests.filter((r) => r.headers.authorization).map((r) => r.path)).toEqual(['/api/products']);
    expect(store.requests.every((r) => r.headers.accept === 'application/json')).toBe(true);
  });

  it.each(['../logout', '..', '.', 'a/b', 'buy_product/x', 'a%2Fb', 'a\\b', 'x?perPage=1', 'x#y', ''])(
    'un slug como %j no llega a pedirse',
    async (slug) => {
      const { store, client } = await setup();
      await expect(client.showProduct(slug)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
      expect(store.requests).toEqual([]);
    },
  );
});

describe('cliente de TioDomin: sesión', () => {
  it('entra una vez y reutiliza el token, también con peticiones a la vez', async () => {
    const { store, client } = await setup({ '/api/products': accountList });
    await Promise.all([client.listAccountProducts(1), client.listAccountProducts(1)]);
    expect(store.paths()).toEqual(['POST /api/login', 'GET /api/products', 'GET /api/products']);
    expect(JSON.parse(store.requests[0].body)).toEqual({ email: USER, password: PASSWORD });
  });

  it('tras un 401 entra otra vez, una sola, y nunca cierra sesión', async () => {
    const { store, client } = await setup({
      '/api/products': (req, res) =>
        req.headers.authorization === 'Bearer token-1' ? reply(res, 401, {}) : accountList(req, res),
    });
    expect((await client.listAccountProducts(1)).total).toBe(1);
    expect(store.paths()).toEqual(['POST /api/login', 'GET /api/products', 'POST /api/login', 'GET /api/products']);
  });

  it('si el segundo token tampoco vale, no sigue creando sesiones', async () => {
    const { store, client } = await setup({ '/api/products': (_, res) => reply(res, 401, {}) });
    await expect(client.listAccountProducts(1)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(client.listAccountProducts(1)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(store.paths().filter((p) => p === 'POST /api/login')).toHaveLength(2);
    expect(store.requests).toHaveLength(4);
  });

  it.each([401, 403, 422])('un login con credenciales rechazadas (%i) no se reintenta', async (status) => {
    const { store, client } = await setup({
      '/api/login': (req, res) => reply(res, status, { message: `mal: ${req.body}` }),
    });
    for (let i = 0; i < 3; i++)
      await expect(client.listAccountProducts(1)).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
    expect(store.requests).toHaveLength(1);
  });

  it.each<[string, Handler, string]>([
    ['un 500', (_, res) => reply(res, 500, {}), 'LOGIN_FAILED'],
    ['una redirección', (_, res) => reply(res, 302, ''), 'LOGIN_FAILED'],
    ['un corte de red', (_, res) => res.destroy(), 'NETWORK'],
    ['un 429', (_, res) => reply(res, 429, {}), 'RATE_LIMITED'],
  ])('%s en el login no bloquea el siguiente intento', async (_name, fail, code) => {
    let failing = true;
    const { store, client } = await setup({
      '/api/login': (req, res) => (failing ? fail(req, res) : reply(res, 200, sample.login('t'))),
      '/api/products': accountList,
    });
    await expect(client.listAccountProducts(1)).rejects.toMatchObject({ code });
    // Cada llamada hace un intento, no varios.
    expect(store.requests).toHaveLength(1);
    failing = false;
    expect((await client.listAccountProducts(1)).total).toBe(1);
  });

  it('una hora después de un login fallido se puede volver a probar', async () => {
    let clock = 0;
    let failing = true;
    const { store, client } = await setup(
      {
        '/api/login': (_, res) => (failing ? reply(res, 422, {}) : reply(res, 200, sample.login('t'))),
        '/api/products': accountList,
      },
      { now: () => clock },
    );
    await expect(client.listAccountProducts(1)).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
    failing = false;
    clock = 59 * 60_000;
    await expect(client.listAccountProducts(1)).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
    expect(store.requests).toHaveLength(1);
    clock = 61 * 60_000;
    expect((await client.listAccountProducts(1)).total).toBe(1);
  });

  it('sin cuenta no hay login', async () => {
    const { store, client } = await setup({}, {}, false);
    expect(client.hasAccount).toBe(false);
    await expect(client.listAccountProducts(1)).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
    expect(store.requests).toEqual([]);
  });

  it('ni la contraseña ni el token salen en errores, registros o el propio cliente', async () => {
    const written: string[] = [];
    const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args) => void written.push(inspect(args))),
    );
    const outs = [process.stdout, process.stderr].map((s) =>
      vi.spyOn(s, 'write').mockImplementation((chunk) => (written.push(String(chunk)), true)),
    );
    const seen: unknown[] = [];
    const echo: Handler = (req, res) =>
      reply(res, 500, { message: `${req.body} ${req.headers.authorization}` });
    const broken: Handler = (req, res) =>
      reply(res, 200, `<${req.body}${req.headers.authorization}`);
    try {
      const failures: Record<string, Handler>[] = [
        { '/api/login': echo },
        { '/api/login': broken },
        { '/api/products': echo },
        { '/api/products': broken },
        { '/api/products': ((_, res) => reply(res, 401, {})) as Handler },
        { '/api/products': ((_, res) => res.destroy()) as Handler },
      ];
      for (const routes of failures) {
        const { client } = await setup(routes);
        seen.push(await client.listAccountProducts(1).catch((e: unknown) => e), client);
      }
      const { client } = await setup({ '/api/products': accountList });
      seen.push(await client.listAccountProducts(1), client);
    } finally {
      [...spies, ...outs].forEach((s) => s.mockRestore());
    }
    expect(seen.filter((s) => s instanceof Error)).toHaveLength(6);
    const text = inspect(seen, { depth: 20, showHidden: true }) + JSON.stringify(seen) + written.join();
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(USER);
    expect(text).not.toMatch(/token-\d|Bearer/);
  });
});

describe('cliente de TioDomin: lectura prudente', () => {
  it('no guarda cookies entre peticiones', async () => {
    const { store, client } = await setup({ '/api/public/products': products, '/api/products': accountList });
    await client.listProducts(1);
    await client.listAccountProducts(1);
    await client.listProducts(2).catch(() => {});
    expect(store.requests.every((r) => r.headers.cookie === undefined)).toBe(true);
  });

  it('una petición a la vez y como mucho 60 por minuto, con el login incluido', async () => {
    let active = 0;
    let most = 0;
    let clock = 0;
    const starts: number[] = [];
    const slow = (answer: Handler): Handler => (req, res) => {
      starts.push(clock);
      most = Math.max(most, ++active);
      setTimeout(() => {
        active--;
        answer(req, res);
      }, 5);
    };
    const { client } = await setup(
      {
        '/api/login': slow((_, res) => reply(res, 200, sample.login('t'))),
        '/api/public/products': slow(products),
        '/api/products': slow(accountList),
      },
      { now: () => clock, sleep: async (ms) => void (clock += ms), minIntervalMs: 1 },
    );
    await Promise.all([1, 1, 1].flatMap((n) => [client.listProducts(n), client.listAccountProducts(n)]));
    expect(most).toBe(1);
    expect(starts).toHaveLength(7);
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(1000);
  });

  it('no sigue redirecciones: el token no sale del sitio', async () => {
    const other = await fakeStore();
    stores.push(other);
    const { store, client } = await setup({
      '/api/products': (_, res) => reply(res, 302, '', { location: `${other.baseUrl}/api/products` }),
      '/api/public/products': (_, res) => reply(res, 301, '', { location: '/api/logout' }),
    });
    await expect(client.listAccountProducts(1)).rejects.toMatchObject({ code: 'REDIRECTED' });
    await expect(client.listProducts(1)).rejects.toMatchObject({ code: 'REDIRECTED' });
    expect(other.requests).toEqual([]);
    expect(store.paths()).not.toContain('GET /api/logout');
  });

  it.each([
    [429, 'RATE_LIMITED'],
    [500, 'SERVER_ERROR'],
    [503, 'SERVER_ERROR'],
    [404, 'NOT_FOUND'],
    [403, 'FORBIDDEN'],
    [400, 'HTTP_ERROR'],
  ])('un %i da %s, sin reintentos', async (status, code) => {
    const { store, client } = await setup({ '/api/public/products': (_, res) => reply(res, status, {}) });
    await expect(client.listProducts(1)).rejects.toMatchObject({ code });
    expect(store.requests).toHaveLength(1);
  });

  it('respuesta rota, de otra forma o de otra página', async () => {
    for (const body of ['<html>', '{"data":', { data: [] }, sample.publicPage([], { page: 7 })]) {
      const { client } = await setup({ '/api/public/products': (_, res) => reply(res, 200, body) });
      await expect(client.listProducts(1)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    }
  });

  it('corta lo demasiado grande y lo que tarda demasiado, aunque ya haya empezado', async () => {
    const big = await setup({ '/api/public/products': (_, res) => reply(res, 200, 'x'.repeat(2000)) }, { maxBytes: 1000 });
    await expect(big.client.listProducts(1)).rejects.toMatchObject({ code: 'TOO_LARGE' });
    const slow = await setup({ '/api/public/products': (_, res) => void res.write('{') }, { timeoutMs: 50 });
    await expect(slow.client.listProducts(1)).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('sin conexión da NETWORK', async () => {
    const { store, client } = await setup();
    await store.close();
    await expect(client.listProducts(1)).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('se cancela antes, durante la pausa y durante la respuesta', async () => {
    const { store, client } = await setup({ '/api/public/products': products, '/api/departments': () => {} }, { sleep: undefined });
    await expect(client.listProducts(1, AbortSignal.abort())).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(store.requests).toHaveLength(0);
    await client.listProducts(1);
    const started = Date.now();
    await expect(client.listProducts(1, AbortSignal.timeout(20))).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(Date.now() - started).toBeLessThan(500);
    expect(store.requests).toHaveLength(1);
    const during = await setup({ '/api/departments': () => {} });
    await expect(during.client.listDepartments(AbortSignal.timeout(50))).rejects.toMatchObject({ code: 'CANCELLED' });
    // Una petición cancelada no bloquea las siguientes.
    await expect(during.client.listProducts(1)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('cliente de TioDomin: cola y reloj', () => {
  it('cancelar una petición en cola responde ya, y no llega a salir', async () => {
    let answer = () => {};
    const { store, client } = await setup({
      '/api/public/products': (req, res) => void (answer = () => products(req, res)),
      '/api/departments': (_, res) => reply(res, 200, sample.departments()),
    });
    const first = client.listProducts(1);
    let firstDone = false;
    void first.then(() => (firstDone = true));
    await vi.waitFor(() => expect(store.requests).toHaveLength(1));
    const queued = client.listBrands(AbortSignal.timeout(20)).catch((e: unknown) => e);
    const outcome = await Promise.race([queued, new Promise((done) => setTimeout(done, 1000, 'sigue en cola'))]);
    expect(outcome).toMatchObject({ code: 'CANCELLED' });
    expect(firstDone).toBe(false);
    answer();
    await first;
    await client.listDepartments();
    expect(store.paths()).toEqual(['GET /api/public/products', 'GET /api/departments']);
  });

  it('si el reloj del equipo retrocede, la pausa no crece', async () => {
    const pauses: number[] = [];
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const { client } = await setup({ '/api/public/products': products }, { sleep: async (ms) => void pauses.push(ms) });
      await client.listProducts(1);
      clock.mockReturnValue(start - 3_600_000);
      await client.listProducts(1);
    } finally {
      clock.mockRestore();
    }
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toBeLessThanOrEqual(1100);
  });
});

describe('configuración', () => {
  const env = (values: Record<string, string>) => (key: string) => values[key];
  const base = { TIODOMIN_BASE_URL: 'https://tienda.example', TIODOMIN_BASE_CURRENCY: 'USD' };

  it('sin dirección no hay conector; sin cuenta, solo lo público', () => {
    expect(readTioDominConfig(env({}))).toBeNull();
    expect(readTioDominConfig(env({ TIODOMIN_BASE_URL: ' ' }))).toBeNull();
    expect(readTioDominConfig(env(base))).toEqual({ baseUrl: 'https://tienda.example', currency: 'USD', account: null });
    expect(readTioDominConfig(env({ ...base, TIODOMIN_USER: USER, TIODOMIN_PASSWORD: PASSWORD }))?.account).toEqual(account);
  });

  it.each(['http://tienda.example', 'ftp://localhost', 'https://u:p@tienda.example', 'https://tienda.example/api', 'https://tienda.example?a=1', 'http://localhost.evil.example', 'nada'])(
    'rechaza %s sin repetirla en el error',
    (url) => {
      const read = () => readTioDominConfig(env({ ...base, TIODOMIN_BASE_URL: url }));
      expect(read).toThrow(/TIODOMIN_BASE_URL/);
      expect(read).not.toThrow(url);
      expect(() => createTioDominClient({ baseUrl: url, currency: 'USD', account: null })).toThrow(/TIODOMIN_BASE_URL/);
    },
  );

  it('http solo en local; la moneda y la cuenta, completas', () => {
    for (const url of ['http://localhost:8000', 'http://127.0.0.1:8000', 'http://[::1]:8000'])
      expect(readTioDominConfig(env({ ...base, TIODOMIN_BASE_URL: url }))?.baseUrl).toBe(url);
    expect(() => readTioDominConfig(env({ ...base, TIODOMIN_BASE_CURRENCY: '' }))).toThrow(/TIODOMIN_BASE_CURRENCY/);
    expect(() => readTioDominConfig(env({ ...base, TIODOMIN_BASE_CURRENCY: '$' }))).toThrow(/TIODOMIN_BASE_CURRENCY/);
    expect(() => readTioDominConfig(env({ ...base, TIODOMIN_USER: USER }))).toThrow(/TIODOMIN_PASSWORD/);
  });
});
