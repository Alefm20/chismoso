import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { MI_DISENO_CSS } from './mi-diseno.css.js';
import type { MasterSection, MasterText, ResumeMasterContent } from './resume-master.js';

// Plantilla «Mi diseño» (carta, dos columnas). El HTML es el contrato estable:
// cada parte lleva `data-part` y el aspecto vive entero en el CSS, que se puede
// sustituir sin tocar la estructura.
export interface Photo {
  mime: 'image/jpeg' | 'image/png';
  data: Buffer;
}

const require = createRequire(import.meta.url);
const FONTS = [
  ['Lato', 'lato'],
  ['League Spartan', 'league-spartan'],
] as const;

let fontCss: string | undefined;
// latin-ext va después: dentro de su rango gana a latin.
function fonts() {
  fontCss ??= FONTS.flatMap(([family, id]) =>
    [400, 700].flatMap((weight) =>
      ['latin', 'latin-ext'].map((subset) => {
        const file = require.resolve(`@fontsource/${id}/files/${id}-${subset}-${weight}-normal.woff2`);
        const range = subset === 'latin-ext' ? 'unicode-range:U+0100-02FF,U+1E00-1EFF;' : '';
        return `@font-face{font-family:'${family}';font-weight:${weight};${range}src:url(data:font/woff2;base64,${readFileSync(file).toString('base64')}) format('woff2')}`;
      }),
    ),
  ).join('\n');
  return fontCss;
}

// Todo lo variable pasa por `e()`; la política de contenido bloquea scripts y red.
const e = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const href = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);
const shown = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/$/, '');

const svg = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const ICONS = {
  person: svg('M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z'),
  work: svg('M9 3h6a2 2 0 0 1 2 2v2h3a1 1 0 0 1 1 1v4H3V8a1 1 0 0 1 1-1h3V5a2 2 0 0 1 2-2Zm0 4h6V5H9v2ZM3 14h7v2h4v-2h7v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6Z'),
  study: svg('M12 4 1 9l11 5 9-4.1V17h2V9L12 4ZM5 13.2V17c0 1.7 3.1 3 7 3s7-1.3 7-3v-3.8l-7 3.2-7-3.2Z'),
  email: svg('M3 5h18a1 1 0 0 1 1 1v.5l-10 6-10-6V6a1 1 0 0 1 1-1ZM2 9l10 6 10-6v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V9Z'),
  phone: svg('M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2Z'),
  location: svg('M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z'),
  link: svg('M3.9 12a3.1 3.1 0 0 1 3.1-3.1h4V7H7a5 5 0 0 0 0 10h4v-1.9H7A3.1 3.1 0 0 1 3.9 12ZM8 13h8v-2H8v2Zm9-6h-4v1.9h4a3.1 3.1 0 0 1 0 6.2h-4V17h4a5 5 0 0 0 0-10Z'),
};

// El icono es solo decorativo: se elige por el título de la sección.
function iconFor(title: string) {
  if (/perfil|sobre|resumen/i.test(title)) return ICONS.person;
  if (/objetivo|formaci|educaci|estudio|curso|certific/i.test(title)) return ICONS.study;
  return ICONS.work;
}

const bullets = (items: MasterText[]) => (items.length ? `<ul>${items.map((i) => `<li data-part="item">${e(i.text)}</li>`).join('')}</ul>` : '');

function body(s: MasterSection): string {
  switch (s.type) {
    case 'text':
      return s.paragraphs.map((p) => `<p data-part="paragraph">${e(p.text)}</p>`).join('');
    case 'list':
      return bullets(s.items);
    case 'groups':
      return s.groups.map((g) => `<div data-part="group"><h3>${e(g.label)}</h3>${bullets(g.items)}</div>`).join('');
    case 'entries':
      return s.entries
        .map((x) => {
          const meta = [
            x.entity ? `<span data-part="entity">${e(x.entity)}</span>` : '',
            x.period ? `<span data-part="period">${e(x.period)}</span>` : '',
          ].join('');
          return `<article data-part="entry"><header data-part="entry-head"><h3>${e(x.title)}</h3>${meta ? `<div data-part="entry-meta">${meta}</div>` : ''}</header>${bullets(x.bullets)}</article>`;
        })
        .join('');
  }
}

const section = (s: MasterSection) =>
  `<section data-part="section" data-type="${s.type}"><div data-part="section-head"><span data-part="icon">${iconFor(s.title)}</span><h2>${e(s.title)}</h2></div><div data-part="section-body">${body(s)}</div></section>`;

function contact(h: ResumeMasterContent['header']) {
  const row = (kind: keyof typeof ICONS, value: string) => `<li data-part="contact-item" data-kind="${kind}">${ICONS[kind]}<span>${value}</span></li>`;
  const rows = [
    row('email', `<a href="mailto:${e(h.email)}">${e(h.email)}</a>`),
    h.phone ? row('phone', e(h.phone)) : '',
    h.location ? row('location', e(h.location)) : '',
    ...h.links.map((l) => row('link', `<a href="${e(href(l.url))}">${e(shown(l.url))}</a>`)),
  ];
  return `<section data-part="contact"><div data-part="section-head"><h2>Contacto</h2></div><ul>${rows.join('')}</ul></section>`;
}

export function renderMiDisenoHtml(master: ResumeMasterContent, photo?: Photo | null): string {
  const h = master.header;
  const column = (placement: MasterSection['placement']) => master.sections.filter((s) => s.placement === placement).map(section).join('');
  const picture = photo ? `<img data-part="photo" alt="" src="data:${photo.mime};base64,${photo.data.toString('base64')}">` : '';

  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<title>CV · ${e(h.name)}</title><style>${fonts()}${MI_DISENO_CSS}</style></head><body data-template="mi-diseno" data-photo="${photo ? 'yes' : 'no'}">
<header data-part="header"><h1>${e(h.name)}</h1><p data-part="role">${e(h.title)}</p></header>
${picture}
<div data-part="columns"><aside data-part="sidebar">${contact(h)}${column('sidebar')}</aside>
<main data-part="main">${column('main')}</main></div>
</body></html>`;
}
