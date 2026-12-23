import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SITE,
  CHALLENGE,
  SHELL,
  MAX_BYTES,
  html,
  json,
  redirect,
  listing,
  shop,
  CREATE,
  EXECUTE,
  DELETE,
  STATUS,
  drawn,
  maxun,
  css,
  recipe,
  PAGE,
  skus,
  codes,
  closeServers,
  withoutMaxun,
} from '../../../../../test/helpers/shop-and-maxun.js';
import { createSafeReader } from '../../reader/safe-reader.js';
import { recipeSchema } from '../../recipe/recipe.schema.js';
import { runRecipe } from '../run-recipe.js';

beforeEach(withoutMaxun);
afterEach(closeServers);

describe('motor con el lector seguro real', () => {
  it('página normal: productos leídos y agente identificado', async () => {
    const web = await shop({ [PAGE]: html(listing('A', 'B')) });
    const { items, stats, errors } = await runRecipe(recipe('html'), web.deps);
    expect(skus(items)).toEqual(['A', 'B']);
    expect(items[0]).toMatchObject({ price: '99', currency: 'USD' });
    expect(errors).toEqual([]);
    expect(stats).toMatchObject({ stopReason: 'COMPLETED', complete: true });
    expect([...web.agents]).toEqual([expect.stringMatching(/^Chismoso/)]);
  });

  it('api JSON', async () => {
    const web = await shop({
      'GET /api': json(200, { list: [{ id: 'A', n: 'Uno', p: '5', u: '/a' }] }),
    });
    const field = (path: string) => ({ from: 'json', path });
    const { items, stats } = await runRecipe(
      recipeSchema.parse({
        ...recipe('html'),
        method: 'json-api',
        categories: [{ name: 'x', url: `${SITE}/api`, categoryKey: 'x' }],
        item: { path: 'list', link: field('u') },
        fields: { title: field('n'), price: field('p'), sku: field('id') },
      }),
      web.deps,
    );
    expect(skus(items)).toEqual(['A']);
    expect(stats.complete).toBe(true);
  });

  it('redirección dentro del sitio: se sigue; fuera: no', async () => {
    const inside = await shop({
      [PAGE]: redirect('/telefonos'),
      'GET /telefonos': html(listing('A')),
    });
    const ok = await runRecipe(recipe('html'), inside.deps);
    expect(skus(ok.items)).toEqual(['A']);
    expect(ok.pages[0].finalUrl).toBe(`${SITE}/telefonos`);

    const outside = await shop({ [PAGE]: redirect('http://otra.example/') });
    const no = await runRecipe(recipe('html'), outside.deps);
    expect(no.items).toEqual([]);
    expect(no.errors[0].message).toContain('redirección a otro dominio');
    expect(no.stats.complete).toBe(false);
    expect(outside.pages()).toEqual([PAGE]);
  });

  it('robots.txt prohíbe la página: no se pide', async () => {
    const web = await shop({ 'GET /privado': html(listing('A')) });
    const { errors, stats } = await runRecipe(
      recipe('html', { categories: [], entryUrls: [`${SITE}/privado`] }),
      web.deps,
    );
    expect(codes(errors)).toContain('ROBOTS');
    expect(stats.complete).toBe(false);
    expect(web.pages()).toEqual([]);
  });

  it('tamaño máximo: 5 MB se leen, un byte más se rechaza', async () => {
    const sized = (bytes: number) => {
      const page = listing('A');
      const padding = bytes - Buffer.byteLength(page);
      return html(`${page}${' '.repeat(padding)}`);
    };
    const exact = await shop({ [PAGE]: sized(MAX_BYTES) });
    expect(skus((await runRecipe(recipe('html'), exact.deps)).items)).toEqual([
      'A',
    ]);

    const over = await shop({ [PAGE]: sized(MAX_BYTES + 1) });
    const { items, errors, stats } = await runRecipe(recipe('html'), over.deps);
    expect(items).toEqual([]);
    expect(errors[0]).toMatchObject({
      code: 'READ_FAILED',
      message: expect.stringContaining('demasiado grande'),
    });
    expect(stats.complete).toBe(false);
  });

  it('una tienda que resuelve a una dirección interna no recibe nada', async () => {
    const web = await shop({ [PAGE]: html(listing('A')) });
    const origin = `http://interna.example:${web.port}`;
    const { errors, stats } = await runRecipe(
      recipe('html', { categories: [], entryUrls: [`${origin}/moviles`] }),
      {
        ...web.deps,
        reader: createSafeReader({
          lookup: async () => [{ address: '127.0.0.1', family: 4 }],
          sleep: async () => {},
        }),
      },
    );
    expect(errors[0].message).toMatch(/privada/);
    expect(stats.complete).toBe(false);
    expect(web.calls).toEqual([]);
  });
});

// Un bloqueo se cuenta como bloqueo con los dos métodos y nunca llega a Maxun.
describe.each(['html', 'browser'] as const)('bloqueos · %s', (method) => {
  it.each([
    ['403', html('prohibido', 403)],
    ['429', html('despacio', 429)],
    ['desafío con 200', html(CHALLENGE)],
    ['desafío con 503', html(CHALLENGE, 503)],
  ])('%s: BLOCKED, sin insistir', async (_name, handler) => {
    const browser = await maxun();
    const web = await shop({ [PAGE]: handler });
    const { items, errors, stats } = await runRecipe(recipe(method), web.deps);
    expect(items).toEqual([]);
    expect(codes(errors)).toContain('BLOCKED');
    expect(stats).toMatchObject({ stopReason: 'BLOCKED', complete: false });
    expect(web.pages()).toEqual([PAGE]);
    expect(browser.calls.filter((c) => c !== STATUS)).toEqual([]);
  });
});

describe('motor con el lector con navegador', () => {
  it('extrae los productos del HTML dibujado por Maxun', async () => {
    const browser = await maxun();
    const web = await shop({ [PAGE]: html(SHELL) });
    const { items, stats } = await runRecipe(recipe('browser'), web.deps);
    expect(skus(items)).toEqual(['A', 'B']);
    expect(stats).toMatchObject({ stopReason: 'COMPLETED', complete: true });
    expect(web.pages()).toEqual([PAGE]);
    expect(browser.calls).toEqual([STATUS, CREATE, EXECUTE, DELETE]);
  });

  it('los demás métodos no tocan Maxun', async () => {
    const browser = await maxun();
    const web = await shop({ [PAGE]: html(listing('A')) });
    await runRecipe(recipe('html'), web.deps);
    expect(browser.calls).toEqual([]);
  });

  it('un salto con JavaScript fuera del sitio se descarta', async () => {
    await maxun({
      [EXECUTE]: drawn(listing('X'), { url: 'http://otra.example/' }),
    });
    const web = await shop({ [PAGE]: html(SHELL) });
    const { items, errors, stats } = await runRecipe(
      recipe('browser'),
      web.deps,
    );
    expect(items).toEqual([]);
    expect(errors[0].message).toContain('fuera del sitio');
    expect(stats.complete).toBe(false);
  });

  it('un desafío que solo aparece en el navegador también es bloqueo', async () => {
    await maxun({ [EXECUTE]: drawn(CHALLENGE) });
    const web = await shop({ [PAGE]: html(SHELL) });
    const { stats } = await runRecipe(recipe('browser'), web.deps);
    expect(stats).toMatchObject({ stopReason: 'BLOCKED', complete: false });
  });

  it('Maxun devuelve más de 5 MB: no se usa', async () => {
    await maxun({ [EXECUTE]: drawn(listing('A') + ' '.repeat(MAX_BYTES)) });
    const web = await shop({ [PAGE]: html(SHELL) });
    const { items, errors, stats } = await runRecipe(
      recipe('browser'),
      web.deps,
    );
    expect(items).toEqual([]);
    expect(errors[0].message).toContain('5 MB');
    expect(stats.complete).toBe(false);
  });

  it.each([
    ['sin configurar', async () => {}, /faltan MAXUN_API_URL/],
    ['caído', async () => (await maxun()).close(), /no responde/],
    [
      'clave rechazada',
      async () => void (await maxun({ [STATUS]: json(401, {}) })),
      /no responde o rechaza la clave/,
    ],
  ])(
    'Maxun %s: error claro sin visitar la tienda',
    async (_name, prepare, message) => {
      await prepare();
      const web = await shop({ [PAGE]: html(SHELL) });
      const { errors, stats } = await runRecipe(recipe('browser'), web.deps);
      expect(codes(errors)).toContain('UNAVAILABLE');
      expect(errors[0].message).toMatch(message);
      expect(stats).toMatchObject({
        stopReason: 'UNAVAILABLE',
        complete: false,
      });
      expect(web.calls).toEqual([]);
    },
  );

  it('Maxun cae a mitad: conserva lo leído y no culpa a la tienda', async () => {
    let executions = 0;
    await maxun({
      [EXECUTE]: (req, res, body) =>
        ++executions === 1
          ? drawn(listing('A'))(req, res, body)
          : void res.destroy(),
    });
    const web = await shop({
      [PAGE]: html(SHELL),
      'GET /tabletas': html(SHELL),
    });
    const { items, stats } = await runRecipe(
      recipe('browser', {
        categories: [
          { name: 'M', url: `${SITE}/moviles`, categoryKey: 'moviles' },
          { name: 'T', url: `${SITE}/tabletas`, categoryKey: 'tabletas' },
        ],
      }),
      web.deps,
    );
    expect(skus(items)).toEqual(['A']);
    expect(stats).toMatchObject({ stopReason: 'UNAVAILABLE', complete: false });
    expect(stats.categories).toEqual([
      { categoryKey: 'moviles', complete: true },
      { categoryKey: 'tabletas', complete: false },
    ]);
  });
});

describe('cancelación a medias', () => {
  const two = {
    categories: [
      { name: 'M', url: `${SITE}/moviles`, categoryKey: 'moviles' },
      { name: 'T', url: `${SITE}/tabletas`, categoryKey: 'tabletas' },
    ],
  };

  it('lector seguro: con la segunda página colgada, conserva la primera', async () => {
    const cancel = new AbortController();
    const web = await shop({
      [PAGE]: html(listing('A')),
      'GET /tabletas': () => cancel.abort(),
    });
    const { items, stats } = await runRecipe(recipe('html', two), {
      ...web.deps,
      signal: cancel.signal,
    });
    expect(skus(items)).toEqual(['A']);
    expect(stats).toMatchObject({ stopReason: 'ABORTED', complete: false });
  });

  it('navegador: corta la lectura de Maxun y borra su robot', async () => {
    const cancel = new AbortController();
    const browser = await maxun({ [EXECUTE]: () => cancel.abort() });
    const web = await shop({ [PAGE]: html(SHELL) });
    const { stats } = await runRecipe(recipe('browser', two), {
      ...web.deps,
      signal: cancel.signal,
    });
    expect(stats).toMatchObject({ stopReason: 'ABORTED', complete: false });
    await vi.waitFor(() => expect(browser.calls).toContain(DELETE));
    expect(web.pages()).toEqual([PAGE]);
  });
});
