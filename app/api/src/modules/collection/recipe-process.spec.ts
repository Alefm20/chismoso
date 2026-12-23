import { execFileSync } from 'node:child_process';
import { localSites, siteRecipe, testProcess } from '../../../test/helpers/collection-site.js';
import { recipeSchema } from './recipe/recipe.schema.js';
import { parseReading } from './run-result.schema.js';

const HOST = 'tienda.example';
const recipe = recipeSchema.parse(siteRecipe(HOST));
const signal = () => new AbortController().signal;
/** Hijos de esta prueba que siguen vivos. */
const alive = (port: number) => {
  const lines = execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n');
  return lines.filter((l) => l.includes(`collection-child.ts ${port}`)).length;
};

describe('RecipeProcess', () => {
  let site: Awaited<ReturnType<typeof localSites>>;
  beforeEach(async () => {
    site = await localSites();
    site.sites.set(HOST, { products: [{ sku: 'A', price: '10 USD' }, { sku: 'B', price: '20 USD' }] });
  });
  afterEach(() => site.close());

  it('lee la web en otro proceso y devuelve los productos', async () => {
    const reading = await testProcess(site.port).read(recipe, signal());
    expect(reading.items.map((i) => [i.externalId, i.price, i.currency])).toEqual([['A', '10', 'USD'], ['B', '20', 'USD']]);
    expect(reading.stats).toMatchObject({ complete: true, stopReason: 'COMPLETED', pagesRead: 1 });
    expect(alive(site.port)).toBe(0);
  }, 60_000);

  it('robots.txt detiene la lectura entera y lo dice', async () => {
    site.sites.get(HOST)!.robots = 'User-agent: *\nDisallow: /';
    const reading = await testProcess(site.port).read(recipe, signal());
    expect(reading.errors[0].code).toBe('ROBOTS');
    expect(reading.stats).toMatchObject({ complete: false, stopReason: 'BLOCKED' });
    expect(site.pages(HOST)).toBe(0);
  }, 60_000);

  it('el hijo no recibe ninguna variable de la API', async () => {
    process.env.SECRETO_DE_PRUEBA = 'no debe salir';
    const child = testProcess(site.port, {}, 'env') as unknown as { run(r: unknown, s: AbortSignal): Promise<string> };
    const env = JSON.parse(await child.run(recipe, signal())) as Record<string, string>;
    delete process.env.SECRETO_DE_PRUEBA;
    // Las pone el propio sistema o /bin/sh.
    expect(Object.keys(env).filter((k) => !['PWD', 'SHLVL', '_', 'OLDPWD', '__CF_USER_TEXT_ENCODING'].includes(k))).toEqual([]);
  }, 60_000);

  it('uno bloqueado se cierra a la fuerza al agotar su tiempo', async () => {
    const hung = testProcess(site.port, { marginMs: -55_000 }, 'hang');
    await expect(hung.read(recipe, signal())).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(alive(site.port)).toBe(0);
  }, 60_000);

  it('uno sin memoria muere solo', async () => {
    await expect(testProcess(site.port, { heapMb: 60 }, 'memory').read(recipe, signal())).rejects.toMatchObject({ code: 'CRASHED' });
  }, 60_000);

  it('una respuesta demasiado grande se corta', async () => {
    await expect(testProcess(site.port, { maxOutputBytes: 100 }).read(recipe, signal())).rejects.toMatchObject({ code: 'TOO_BIG' });
  }, 60_000);

  it('una respuesta con otra forma se descarta entera', async () => {
    await expect(testProcess(site.port, {}, 'bad').read(recipe, signal())).rejects.toMatchObject({ code: 'BAD_OUTPUT' });
  }, 60_000);

  it('cancelar lo detiene aunque la web no conteste', async () => {
    site.sites.get(HOST)!.hold = true;
    const stop = new AbortController();
    const reading = testProcess(site.port).read(recipe, stop.signal);
    const failed = expect(reading).rejects.toMatchObject({ code: 'ABORTED' });
    await vi.waitFor(() => expect(site.held.get(HOST)).toHaveLength(1), 50_000);
    stop.abort();
    await failed;
    expect(alive(site.port)).toBe(0);
  }, 60_000);
});

describe('parseReading', () => {
  const item = {
    externalId: 'A', identifiedBy: 'sku', url: `https://${HOST}/p/A`, sourceUrl: `https://${HOST}/`, categoryKey: null,
    capturedAt: '2026-12-20T10:00:00.000Z', title: 'A', price: '10', currency: 'USD', sku: 'A', brand: null,
    availability: null, condition: null, seller: null, raw: { title: 'A' }, errors: [],
  };
  const reading = (items: object[] = [item], stats: object = {}) => ({
    items, errors: [], skipped: [],
    stats: {
      startedAt: item.capturedAt, finishedAt: item.capturedAt, stopReason: 'COMPLETED', complete: true,
      categories: [], pagesRead: 1, itemsFound: items.length, itemsWithErrors: 0, duplicates: 0, ...stats,
    },
  });
  const ok = (value: unknown) => parseReading(value, `https://${HOST}/`) !== null;

  it('admite una lectura normal', () => expect(ok(reading())).toBe(true));
  it.each<[string, unknown]>([
    ['nada', null],
    ['campo desconocido', { ...reading(), html: '<p>' }],
    ['campo desconocido en un producto', reading([{ ...item, html: '<p>' }])],
    ['precio negativo', reading([{ ...item, price: '-1' }])],
    ['precio como número', reading([{ ...item, price: 10 }])],
    ['dirección de otro sitio', reading([{ ...item, url: 'https://otra.example/p' }])],
    ['dirección que no es web', reading([{ ...item, url: 'javascript:alert(1)' }])],
    ['identificador repetido', reading([item, item])],
    ['recuento que no cuadra', reading([item], { itemsFound: 2 })],
    ['completa pero cortada', reading([item], { stopReason: 'BLOCKED' })],
    ['texto enorme', reading([{ ...item, title: 'x'.repeat(5000) }])],
  ])('rechaza: %s', (_, value) => expect(ok(value)).toBe(false));
});
