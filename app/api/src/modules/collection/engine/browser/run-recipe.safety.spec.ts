import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHALLENGE,
  closeServers,
  codes,
  CREATE,
  css,
  DELETE,
  EXECUTE,
  html,
  json,
  listing,
  maxun,
  maxunDrawing,
  PAGE,
  recipe,
  SHELL,
  shop,
  SITE,
  skus,
  STATUS,
  withoutMaxun,
} from '../../../../../test/helpers/shop-and-maxun.js';
import { runRecipe } from '../run-recipe.js';

// Una ejecución «completa» permite retirar ofertas (RULE-021). Con navegador
// solo puede serlo si está demostrado que el listado terminó.
beforeEach(withoutMaxun);
afterEach(closeServers);

const errorPage = (title: string) =>
  `<html><head><title>${title}</title></head><body><center><h1>${title}</h1></center><hr>nginx</body></html>`;
const paged = (changes = {}) =>
  recipe('browser', {
    pagination: { type: 'param', param: 'page' },
    ...changes,
  });
const second = 'GET /moviles?page=2';
const third = 'GET /moviles?page=3';
const shells = {
  [PAGE]: html(SHELL),
  [second]: html(SHELL),
  [third]: html(SHELL),
};
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('C1 · final de un listado por parámetro', () => {
  it.each(['429 Too Many Requests', '403 Forbidden', 'Error 429'])(
    'página dibujada «%s»: BLOCKED y no se sigue visitando',
    async (title) => {
      await maxunDrawing({
        '/moviles': listing('A'),
        '/moviles?page=2': errorPage(title),
        '/moviles?page=3': errorPage(title),
      });
      const web = await shop(shells);
      const { items, stats, errors } = await runRecipe(paged(), web.deps);
      expect(skus(items)).toEqual(['A']);
      expect(stats).toMatchObject({ stopReason: 'BLOCKED', complete: false });
      expect(codes(errors)).toEqual(['BLOCKED']);
      expect(web.pages()).toEqual([PAGE, second]);
    },
  );

  it('página dibujada «502 Bad Gateway»: error, incompleta', async () => {
    await maxunDrawing({
      '/moviles': listing('A'),
      '/moviles?page=2': errorPage('502 Bad Gateway'),
      '/moviles?page=3': errorPage('502 Bad Gateway'),
    });
    const web = await shop(shells);
    const { stats, errors } = await runRecipe(paged(), web.deps);
    expect(stats.complete).toBe(false);
    expect(codes(errors)).toEqual(['HTTP', 'HTTP']);
    expect(errors[0].message).toContain('502');
  });

  it.each([
    ['carcasa sin dibujar', SHELL],
    ['body vacío', '<html><body></body></html>'],
    ['«404 Not Found» dibujado', errorPage('404 Not Found')],
    ['la primera página repetida', listing('A')],
  ])('%s: no confirma el final', async (_name, page) => {
    await maxunDrawing({
      '/moviles': listing('A'),
      '/moviles?page=2': page,
      '/moviles?page=3': page,
    });
    const web = await shop(shells);
    const { items, stats, errors } = await runRecipe(paged(), web.deps);
    expect(skus(items)).toEqual(['A']);
    expect(stats).toMatchObject({ stopReason: 'COMPLETED', complete: false });
    expect(stats.categories[0].complete).toBe(false);
    expect(new Set(codes(errors))).toEqual(new Set(['UNCONFIRMED_END']));
    expect(errors[0].message).toMatch(/no confirma/);
  });

  it.each([404, 410])('un %i real de la tienda sí lo confirma', async (s) => {
    await maxunDrawing({ '/moviles': listing('A') });
    const web = await shop({
      [PAGE]: html(SHELL),
      [second]: html('fin', s),
      [third]: html('fin', s),
    });
    const { stats, errors } = await runRecipe(paged(), web.deps);
    expect(errors).toEqual([]);
    expect(stats).toMatchObject({ stopReason: 'COMPLETED', complete: true });
  });

  it('página vacía a mitad y 404 después: sigue incompleta', async () => {
    await maxunDrawing({ '/moviles': listing('A'), '/moviles?page=2': SHELL });
    const web = await shop({ [PAGE]: html(SHELL), [second]: html(SHELL) });
    const { stats } = await runRecipe(paged(), web.deps);
    expect(stats.complete).toBe(false);
  });

  it('productos llamados como un error no son un bloqueo', async () => {
    const named = (title: string) =>
      `<title>${title}</title><h1>${title}</h1><div class="card" data-id="X"><a href="/p/X">${title}</a><b>429 USD</b></div>`;
    await maxunDrawing({ '/moviles': named('429 Too Many Requests') });
    const web = await shop({ [PAGE]: html(SHELL) });
    const { items, stats, errors } = await runRecipe(paged(), web.deps);
    expect(items[0]).toMatchObject({
      title: '429 Too Many Requests',
      price: '429',
    });
    expect(errors).toEqual([]);
    expect(stats.complete).toBe(true);
  });

  it('una ficha llamada «403 Forbidden» con precio se lee', async () => {
    await maxunDrawing({
      '/moviles': listing('X'),
      '/p/X':
        '<title>403 Forbidden</title><a class="t">403 Forbidden</a><b>9 USD</b>',
    });
    const web = await shop({ [PAGE]: html(SHELL), 'GET /p/X': html(SHELL) });
    const { items, stats } = await runRecipe(detailRecipe(), web.deps);
    expect(items[0]).toMatchObject({ title: '403 Forbidden', price: '9' });
    expect(stats.complete).toBe(true);
  });

  it('una ficha dibujada como «429» es bloqueo, no un producto', async () => {
    await maxunDrawing({
      '/moviles': listing('X'),
      '/p/X': errorPage('429 Too Many Requests'),
    });
    const web = await shop({ [PAGE]: html(SHELL), 'GET /p/X': html(SHELL) });
    const { items, stats } = await runRecipe(detailRecipe(), web.deps);
    expect(items).toEqual([]);
    expect(stats.stopReason).toBe('BLOCKED');
  });

  it('el método html no cambia: dos páginas vacías son el final', async () => {
    const web = await shop({
      [PAGE]: html(listing('A')),
      [second]: html(SHELL),
      [third]: html(SHELL),
    });
    const { stats, errors } = await runRecipe(
      recipe('html', { pagination: { type: 'param', param: 'page' } }),
      web.deps,
    );
    expect(errors).toEqual([]);
    expect(stats.complete).toBe(true);
  });
});

const detailRecipe = () =>
  recipe('browser', {
    item: { path: '.card', link: css('a', 'href'), detail: true },
    fields: { title: css('.t'), price: css('b') },
  });

describe('I1 · listado con enlace «siguiente»', () => {
  const linked = (method: 'html' | 'browser') =>
    recipe(method, {
      pagination: { type: 'next-link', path: '.sig', attr: 'href' },
    });
  const next = '<a class="sig" href="/moviles?page=2">Siguiente</a>';

  it('con navegador, que falte el enlace deja la ejecución incompleta', async () => {
    await maxunDrawing({
      '/moviles': listing('A') + next,
      '/moviles?page=2': listing('B'),
    });
    const web = await shop(shells);
    const { items, stats, errors } = await runRecipe(
      linked('browser'),
      web.deps,
    );
    expect(skus(items)).toEqual(['A', 'B']);
    expect(stats).toMatchObject({ stopReason: 'COMPLETED', complete: false });
    expect(codes(errors)).toEqual(['UNCONFIRMED_END']);
  });

  it('también si «siguiente» vuelve a una página ya leída', async () => {
    await maxunDrawing({
      '/moviles': listing('A') + next,
      '/moviles?page=2': listing('B') + next,
    });
    const web = await shop(shells);
    const { stats } = await runRecipe(linked('browser'), web.deps);
    expect(stats.complete).toBe(false);
  });

  it('el método html no cambia', async () => {
    const web = await shop({ [PAGE]: html(listing('A')) });
    const { stats } = await runRecipe(linked('html'), web.deps);
    expect(stats.complete).toBe(true);
  });
});

it('una receta de una sola página puede quedar completa', async () => {
  await maxunDrawing({ '/moviles': listing('A') });
  const web = await shop(shells);
  const { stats } = await runRecipe(recipe('browser'), web.deps);
  expect(stats.complete).toBe(true);
});

describe('I2 · el navegador acaba en otra dirección', () => {
  const moved = (page: string) => ({
    html: page,
    url: `${SITE}/ya-no-existe`,
  });

  it('listado: su 404 no es el final de la paginación', async () => {
    await maxunDrawing({
      '/moviles': listing('A'),
      '/moviles?page=2': moved(listing('B')),
      '/moviles?page=3': moved(listing('C')),
    });
    const web = await shop(shells);
    const { stats, errors } = await runRecipe(paged(), web.deps);
    expect(stats.complete).toBe(false);
    expect(codes(errors)).toContain('READ_FAILED');
  });

  it('ficha: su 404 no la da por retirada', async () => {
    await maxunDrawing({
      '/moviles': listing('X'),
      '/p/X': moved('<a class="t">X</a><b>9 USD</b>'),
    });
    const web = await shop({ [PAGE]: html(SHELL), 'GET /p/X': html(SHELL) });
    const { stats, skipped } = await runRecipe(detailRecipe(), web.deps);
    expect(skipped).toEqual([
      expect.objectContaining({ url: `${SITE}/p/X`, reason: 'READ_FAILED' }),
    ]);
    expect(stats.complete).toBe(false);
  });

  it('un desafío no desaparece: BLOCKED sin otra visita', async () => {
    await maxunDrawing({ '/moviles': moved(CHALLENGE) });
    const web = await shop(shells);
    const { stats } = await runRecipe(paged(), web.deps);
    expect(stats.stopReason).toBe('BLOCKED');
    expect(web.pages()).toEqual([PAGE]);
  });
});

describe('I3 · los fallos de Maxun no son de la tienda', () => {
  const many = {
    categories: [1, 2, 3, 4, 5, 6].map((n) => ({
      name: `C${n}`,
      url: `${SITE}/c${n}`,
      categoryKey: `c${n}`,
    })),
  };
  it.each([
    ['crear responde 502', { [CREATE]: json(502, {}) }],
    ['crear responde 429', { [CREATE]: json(429, {}) }],
    ['crear con otra forma', { [CREATE]: json(201, { data: { id: 'r-1' } }) }],
    ['ejecutar responde 500', { [EXECUTE]: json(500, {}) }],
    ['ejecutar con otra forma', { [EXECUTE]: json(200, { ok: true }) }],
  ])('%s: UNAVAILABLE a la primera', async (_name, routes) => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    await maxun(routes);
    const web = await shop(
      Object.fromEntries(
        [1, 2, 3, 4, 5, 6].map((n) => [`GET /c${n}`, html(SHELL)]),
      ),
    );
    const { stats, errors } = await runRecipe(
      recipe('browser', many),
      web.deps,
    );
    warn.mockRestore();
    expect(stats).toMatchObject({ stopReason: 'UNAVAILABLE', complete: false });
    expect(codes(errors)).toEqual(['UNAVAILABLE']);
    expect(web.pages()).toEqual(['GET /c1']);
  });
});

it('N5 · robots que ya existían una y otra vez: UNAVAILABLE, no SITE_DOWN', async () => {
  await maxun({
    [CREATE]: json(200, {
      existing: true,
      data: { recording_meta: { id: 'r-1' } },
    }),
  });
  const numbers = [1, 2, 3, 4, 5, 6];
  const web = await shop(
    Object.fromEntries(numbers.map((n) => [`GET /c${n}`, html(SHELL)])),
  );
  const { stats, errors } = await runRecipe(
    recipe('browser', {
      categories: numbers.map((n) => ({
        name: `C${n}`,
        url: `${SITE}/c${n}`,
        categoryKey: `c${n}`,
      })),
    }),
    web.deps,
  );
  expect(stats).toMatchObject({ stopReason: 'UNAVAILABLE', complete: false });
  expect(codes(errors)).toEqual(['READ_FAILED', 'READ_FAILED', 'UNAVAILABLE']);
});

describe('I5 · nada sigue después de entregar el resultado', () => {
  /** Reloj al que le quedan 40 ms en cuanto se consulta el estado de Maxun. */
  function almostOver() {
    const start = Date.parse('2026-12-23T10:00:00Z');
    let clock = start;
    const status: Parameters<typeof maxun>[0] = {
      [STATUS]: (req, res, body) => {
        clock = start + 5 * 60_000 - 40;
        json(200, {})(req, res, body);
      },
    };
    return { now: () => clock, status };
  }

  it('agotado el tiempo mientras contesta la tienda: no se crea ningún robot', async () => {
    const { now, status } = almostOver();
    const browser = await maxun(status);
    const web = await shop({
      [PAGE]: (req, res, body) =>
        void setTimeout(() => html(SHELL)(req, res, body), 100),
    });
    const result = await runRecipe(recipe('browser'), { ...web.deps, now });
    const delivered = structuredClone(result);
    expect(result.stats.stopReason).toBe('MAX_MINUTES');
    await later(250);
    expect(browser.calls).toEqual([STATUS]);
    expect(web.pages()).toEqual([PAGE]);
    expect(result).toEqual(delivered);
  });

  it('un fallo tardío de Maxun no cambia el resultado', async () => {
    const { now, status } = almostOver();
    await maxun({
      ...status,
      [CREATE]: (req, res, body) =>
        void setTimeout(() => json(401, {})(req, res, body), 120),
    });
    const web = await shop({ [PAGE]: html(SHELL) });
    const result = await runRecipe(recipe('browser'), { ...web.deps, now });
    const delivered = structuredClone(result);
    expect(result.stats.stopReason).toBe('MAX_MINUTES');
    await later(250);
    expect(result).toEqual(delivered);
  });

  it('agotado el tiempo con Maxun leyendo: se corta y se borra el robot', async () => {
    const { now, status } = almostOver();
    const browser = await maxun({ ...status, [EXECUTE]: () => {} });
    const web = await shop({ [PAGE]: html(SHELL) });
    const { stats } = await runRecipe(recipe('browser'), { ...web.deps, now });
    expect(stats.stopReason).toBe('MAX_MINUTES');
    await vi.waitFor(() => expect(browser.calls).toContain(DELETE));
  });
});

describe('M2 · cancelación al comprobar Maxun', () => {
  it('ya cancelada: ABORTED sin preguntar a Maxun', async () => {
    const browser = await maxun();
    const web = await shop(shells);
    const { stats } = await runRecipe(recipe('browser'), {
      ...web.deps,
      signal: AbortSignal.abort(),
    });
    expect(stats.stopReason).toBe('ABORTED');
    expect(browser.calls).toEqual([]);
    expect(web.calls).toEqual([]);
  });

  it('cancelada mientras Maxun no contesta: ABORTED enseguida', async () => {
    const cancel = new AbortController();
    await maxun({ [STATUS]: () => void setTimeout(() => cancel.abort(), 20) });
    const web = await shop(shells);
    const startedAt = Date.now();
    const { stats } = await runRecipe(recipe('browser'), {
      ...web.deps,
      signal: cancel.signal,
    });
    expect(stats.stopReason).toBe('ABORTED');
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });

  it('agotado el tiempo mientras Maxun no contesta: MAX_MINUTES', async () => {
    const start = Date.parse('2026-12-23T10:00:00Z');
    let calls = 0;
    // El inicio fija el tope; después quedan 40 ms.
    const now = () => (calls++ < 2 ? start : start + 5 * 60_000 - 40);
    await maxun({ [STATUS]: () => {} });
    const web = await shop(shells);
    const { stats } = await runRecipe(recipe('browser'), { ...web.deps, now });
    expect(stats.stopReason).toBe('MAX_MINUTES');
  });
});

describe('N1 · productos a medio dibujar', () => {
  const ids = ['P1', 'P2', 'P3', 'P4', 'P5'];
  const good = (sku: string) =>
    `<h1>Producto ${sku}</h1><b>9 USD</b><i class="sku">${sku}</i>`;
  const store = (skusInShop = ids) =>
    shop({
      [PAGE]: html(SHELL),
      ...Object.fromEntries(
        skusInShop.map((id) => [`GET /p/${id}`, html(SHELL)]),
      ),
    });
  const cards = (method: 'html' | 'browser', minItems = 1) =>
    recipe(method, {
      item: { path: '.card', link: css('a', 'href'), detail: true },
      fields: { title: css('h1'), price: css('b'), sku: css('.sku') },
      validation: { minItems },
    });
  const drawAll = (page: (sku: string) => string) =>
    maxunDrawing({
      '/moviles': listing(...ids),
      ...Object.fromEntries(ids.map((id) => [`/p/${id}`, page(id)])),
    });

  it('fichas con límite de visitas: se para en la primera', async () => {
    await drawAll(() => '<h1>Rate limit exceeded</h1>');
    const web = await store();
    const { items, stats, errors, pages } = await runRecipe(
      cards('browser'),
      web.deps,
    );
    expect(items).toEqual([]);
    expect(stats.complete).toBe(false);
    expect(codes(errors)).toContain('BLOCKED');
    expect(pages.map((p) => p.url)).toEqual([
      `${SITE}/moviles`,
      `${SITE}/p/P1`,
    ]);
  });

  it('fichas con carcasa con h1: ninguna se guarda, incompleta', async () => {
    await drawAll(
      () => '<title>Mi Tienda</title><h1>Mi Tienda</h1><div id="app"></div>',
    );
    const web = await store();
    const { items, skipped, stats, errors } = await runRecipe(
      cards('browser', 5),
      web.deps,
    );
    expect(items).toEqual([]);
    expect(skipped).toEqual(
      ids.map((id) => ({
        url: `${SITE}/p/${id}`,
        categoryKey: 'moviles',
        reason: 'INCOMPLETE_ITEM',
      })),
    );
    expect(stats.complete).toBe(false);
    expect(stats.categories[0].complete).toBe(false);
    expect(codes(errors)).toContain('TOO_MANY_SKIPPED');
    expect(errors[0].message).toMatch(/price/);
  });

  it('una sola ficha mala queda en skipped: ningún producto sin contar', async () => {
    await drawAll((id) => (id === 'P3' ? '<h1>Mi Tienda</h1>' : good(id)));
    const web = await store();
    const { items, skipped, stats } = await runRecipe(
      cards('browser'),
      web.deps,
    );
    expect(skus(items)).toEqual(['P1', 'P2', 'P4', 'P5']);
    expect(skipped.map((s) => s.url)).toEqual([`${SITE}/p/P3`]);
    // Localizada en `skipped`, no impide que la ejecución sea completa.
    expect(stats.complete).toBe(true);
  });

  it('un agotado sin precio va a skipped, con su sku', async () => {
    await drawAll((id) =>
      id === 'P3'
        ? '<h1>Producto P3</h1><i class="sku">P3</i><p>Agotado</p>'
        : good(id),
    );
    const web = await store();
    const { skipped } = await runRecipe(cards('browser'), web.deps);
    expect(skipped).toEqual([
      {
        url: `${SITE}/p/P3`,
        externalId: 'P3',
        categoryKey: 'moviles',
        reason: 'INCOMPLETE_ITEM',
      },
    ]);
  });

  const half = (sku: string) =>
    `<div class="card" data-id="${sku}"><a href="/p/${sku}">Producto ${sku}</a></div>`;

  it('sin ficha: las tarjetas a medio dibujar tampoco se guardan', async () => {
    await maxunDrawing({
      '/moviles': listing('A', 'B') + half('C') + half('D') + half('E'),
    });
    const web = await shop({ [PAGE]: html(SHELL) });
    const { items, skipped, stats } = await runRecipe(
      recipe('browser'),
      web.deps,
    );
    expect(skus(items)).toEqual(['A', 'B']);
    expect(skipped.map((s) => s.externalId)).toEqual(['C', 'D', 'E']);
    expect(stats.complete).toBe(false);
  });

  it('una tarjeta a medio dibujar y sin enlace deja la ejecución incompleta', async () => {
    await maxunDrawing({
      '/moviles':
        listing('A', 'B') + '<div class="card" data-id="C"><b>9 USD</b></div>',
    });
    const web = await shop({ [PAGE]: html(SHELL) });
    const { items, skipped, stats } = await runRecipe(
      recipe('browser'),
      web.deps,
    );
    expect(skus(items)).toEqual(['A', 'B']);
    expect(skipped).toEqual([]);
    expect(stats.complete).toBe(false);
  });

  it('el método html no cambia: se guardan con su error', async () => {
    const web = await shop({
      [PAGE]: html(listing('P1')),
      'GET /p/P1': html('<h1>Producto P1</h1>'),
    });
    const detail = await runRecipe(cards('html'), web.deps);
    const single = await shop({ [PAGE]: html(half('A')) });
    const card = await runRecipe(recipe('html'), single.deps);
    for (const { items, skipped, stats } of [detail, card]) {
      expect(items[0].errors[0].code).toBe('REQUIRED_MISSING');
      expect(skipped).toEqual([]);
      expect(stats.complete).toBe(true);
    }
  });
});

describe('N2 · una página repetida no se da por leída', () => {
  const run = async (
    method: 'html' | 'browser',
    pages: Record<string, string>,
  ) => {
    await maxunDrawing(pages);
    const web = await shop(
      Object.fromEntries(
        Object.entries(pages).map(([path, page]) => [
          `GET ${path}`,
          html(method === 'html' ? page : SHELL),
        ]),
      ),
    );
    return runRecipe(
      recipe(method, { pagination: { type: 'param', param: 'page' } }),
      web.deps,
    );
  };
  const thenGone = {
    '/moviles': listing('A'),
    '/moviles?page=2': listing('A'),
  };
  const thenMore = { ...thenGone, '/moviles?page=3': listing('C') };
  const unconfirmed = (...numbers: number[]) =>
    numbers.map((n) => ({
      code: 'UNCONFIRMED_END',
      url: `${SITE}/moviles?page=${n}`,
    }));

  it.each([
    ['y después un 404', thenGone, ['A'], unconfirmed(2)],
    ['y después productos nuevos', thenMore, ['A', 'C'], unconfirmed(2)],
    [
      'dos veces: un aviso por página',
      { ...thenGone, '/moviles?page=3': listing('A') },
      ['A'],
      unconfirmed(2, 3),
    ],
  ])('repetida %s: incompleta', async (_name, pages, found, notes) => {
    const { items, stats, errors } = await run('browser', pages);
    expect(skus(items)).toEqual(found);
    expect(stats).toMatchObject({ stopReason: 'COMPLETED', complete: false });
    expect(errors.map(({ code, url }) => ({ code, url }))).toEqual(notes);
  });

  it.each([
    ['un 404', thenGone],
    ['productos nuevos', thenMore],
  ])('el método html no cambia: repetida y %s', async (_name, pages) => {
    const { stats, errors } = await run('html', pages);
    expect(errors).toEqual([]);
    expect(stats.complete).toBe(true);
  });
});
