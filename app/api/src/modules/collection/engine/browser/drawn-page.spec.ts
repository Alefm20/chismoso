import { describe, expect, it } from 'vitest';
import { css, recipe } from '../../../../../test/helpers/shop-and-maxun.js';
import { drawnErrorStatus } from './drawn-page.js';

const listing = recipe('browser');
const detail = recipe('browser', {
  item: { path: '.card', link: css('a', 'href'), detail: true },
  fields: { title: css('h1'), price: css('.precio') },
});
const jsonLd = recipe('browser', {
  item: { path: '.card', link: css('a', 'href'), detail: true },
  fields: {
    title: { from: 'json-ld', path: 'name' },
    price: { from: 'json-ld', path: 'offers.price' },
  },
});

describe('página de error dibujada por el navegador', () => {
  it.each([
    ['<title>429 Too Many Requests</title><h1>429 Too Many Requests</h1>', 429],
    ['<title>403 Forbidden</title>', 403],
    ['<title>Mi tienda | 403 Forbidden</title><p>Menú</p>', 403],
    ['<body><h1>429</h1><p>Too many requests</p></body>', 429],
    ['<html><body><pre>Error 429</pre></body></html>', 429],
    ['<h1>Error 503: Service Unavailable</h1>', 503],
    ['<h1>HTTP Error 403</h1>', 403],
    ['<h1>502 Bad Gateway</h1>', 502],
    ['<h1>504 Gateway Time-out</h1>', 504],
    ['<h1>Too Many Requests</h1>', 429],
    ['<h1>Forbidden</h1><a href="/">Volver</a>', 403],
    ['<h1>Demasiadas solicitudes</h1>', 429],
    ['<h1>Error 403 - Acceso denegado</h1>', 403],
    ['<h1>Servicio no disponible</h1>', 503],
    ['<h1>500 Internal Server Error</h1>', 500],
  ])('%s → %i', (html, status) => {
    expect(drawnErrorStatus(html, listing)).toBe(status);
    expect(drawnErrorStatus(html, detail)).toBe(status);
  });

  it.each([
    '<title>Móviles</title><div id="app"></div>',
    '<title>404 Not Found</title><h1>404 Not Found</h1>',
    '<title>429</title><h1>429</h1>',
    '<h1>500 GB SSD Kingston</h1>',
    '<h1>Tinta HP 503</h1>',
    '<h1>403 errores famosos (libro)</h1>',
    '<h1>Forbidden Island, juego de mesa</h1>',
    '',
  ])('no lo es: %s', (html) => {
    expect(drawnErrorStatus(html, listing)).toBeUndefined();
    expect(drawnErrorStatus(html, detail)).toBeUndefined();
  });

  it('con productos nunca lo es', () => {
    const card =
      '<h1>403 Forbidden</h1><div class="card"><a href="/p/1">403 Forbidden</a><b>10 USD</b></div>';
    expect(drawnErrorStatus(card, listing)).toBeUndefined();
    expect(drawnErrorStatus(card, detail)).toBeUndefined();
    const page = '<h1>Error 429</h1><i class="precio">10 USD</i>';
    expect(drawnErrorStatus(page, detail)).toBeUndefined();
    const ld =
      '<h1>Error 429</h1><script type="application/ld+json">{"@type":"Product","name":"Error 429"}</script>';
    expect(drawnErrorStatus(ld, jsonLd)).toBeUndefined();
  });
});

describe('N3 · una frase sin código solo cuenta si es casi todo lo que hay', () => {
  it.each([
    ['<title>Forbidden</title><h1>Forbidden</h1><a href="/">Volver</a>', 403],
    ['<body><p>Prohibido.</p></body>', 403],
    ['<h2>Servicio no disponible</h2>', 503],
  ])('%s → %i', (html, status) => {
    expect(drawnErrorStatus(html, detail)).toBe(status);
  });

  const menu = '<a href="/x">Perfumes de mujer</a>'.repeat(20);
  it.each([
    '<title>Prohibido | Tienda</title><h1>Prohibido</h1><p>Perfume. Agotado</p>',
    '<h1>Prohibido</h1><p>Agotado</p>',
    '<h1>Router X</h1><h2>Servicio no disponible</h2><p>Agotado</p>',
    '<title>Prohibido | Tienda</title><div id="app"></div>',
    `<h1>Prohibido</h1>${menu}`,
  ])('no lo es: %s', (html) => {
    expect(drawnErrorStatus(html, detail)).toBeUndefined();
  });
});

it.each([
  ['<title>HTTP Status 403 – Forbidden</title>', 403],
  ['<h1>HTTP Status 403 – Forbidden</h1><p>Apache Tomcat</p>', 403],
  ['<h1>HTTP 429</h1>', 429],
  ['<h1>Error code 429</h1>', 429],
  ['<title>Tienda | Error code: 503</title>', 503],
])('N6 · %s → %i', (html, status) => {
  expect(drawnErrorStatus(html, listing)).toBe(status);
  expect(drawnErrorStatus(html, detail)).toBe(status);
});

describe('un titular que solo puede ser un bloqueo cuenta aunque haya más texto', () => {
  const text = 'You don\'t have permission to access this server. '.repeat(10);
  it.each([
    [`<title>Access Denied</title><h1>Access Denied</h1><p>${text}</p>`, 403],
    [`<h1>Acceso denegado</h1><p>${text}</p>`, 403],
    [`<h1>Rate limit exceeded</h1><p>${text}</p>`, 429],
    [`<title>Too Many Requests | Tienda</title><p>${text}</p>`, 429],
    [`<h1>Demasiadas solicitudes.</h1><p>${text}</p>`, 429],
  ])('%s → %i', (html, status) => {
    expect(drawnErrorStatus(html, listing)).toBe(status);
    expect(drawnErrorStatus(html, detail)).toBe(status);
  });

  it('no lo es si la frase es parte de un nombre', () => {
    const html = `<h1>Póster Access Denied 50x70</h1><p>Agotado. ${text}</p>`;
    expect(drawnErrorStatus(html, detail)).toBeUndefined();
  });
});

describe('N7 · el HTML hostil no ocupa el proceso', () => {
  const many = '<b></b>'.repeat(139_000);
  it.each([
    ['h1 sin cerrar', '<h1>'.repeat(500) + many],
    [
      'h1 sin cerrar tras un error',
      '<h1>Error 429' + '<h1>'.repeat(500) + many,
    ],
    [
      'contenedores sin cerrar tras un error',
      '<h1>Error 429</h1>' +
        '<i class="card">'.repeat(900) +
        many.slice(0, 63_000),
    ],
  ])('%s', (_name, html) => {
    const startedAt = performance.now();
    for (const recipe of [listing, detail]) drawnErrorStatus(html, recipe);
    // Dos lecturas: unas décimas de segundo; sin tope eran varios segundos.
    expect(performance.now() - startedAt).toBeLessThan(2500);
  });
});
