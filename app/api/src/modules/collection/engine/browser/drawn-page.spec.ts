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
