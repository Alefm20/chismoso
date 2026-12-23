// Aspecto de «Mi diseño» (carta = 816 x 1056 px CSS). Solo selecciona elementos
// y atributos `data-part` del HTML de mi-diseno-template.ts.
export const MI_DISENO_CSS = `
@page { size: letter; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 11.6px/1.3 'Lato', sans-serif; color: #22262e; width: 816px; }
a { color: inherit; text-decoration: none; }
h1, h2, h3 { break-after: avoid; }
p, li, h3 { overflow-wrap: anywhere; }

/* El fondo de la raíz pinta la hoja entera, márgenes incluidos: la barra lateral
   sigue igual en todas las páginas. */
html { background: linear-gradient(to right, #fff 39px, #e4e4e4 39px, #e4e4e4 270px, #fff 270px); }

[data-part=header] { margin: 0 34px; min-height: 177px; background: #323b4c; color: #fff; padding: 46px 24px 24px 250px; text-align: center; }
h1 { font: 700 42px/1.1 'League Spartan', sans-serif; text-transform: uppercase; overflow-wrap: anywhere; }
[data-part=role] { font: 400 21px/1.2 'League Spartan', sans-serif; text-transform: uppercase; margin-top: 10px; overflow-wrap: anywhere; }
/* en el flujo: sigue montada sobre el borde de la cabecera aunque esta crezca */
[data-part=photo] { display: block; position: relative; margin: -102px 0 -75px 62px; width: 177px; height: 177px; border-radius: 50%; border: 5px solid #fff; object-fit: cover; background: #fff; }

[data-part=columns] { display: grid; grid-template-columns: 270px 1fr; align-items: start;
  /* margen de cada página sin @page, para que el fondo llegue a los bordes */
  padding: 24px 0 16px; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
[data-part=sidebar] { padding: 2px 18px 0 60px; }
body[data-photo=yes] [data-part=sidebar] { padding-top: 62px; }
[data-part=main] { padding: 16px 81px 0 14px; }

[data-part=section-head] { break-inside: avoid; break-after: avoid; }
h2 { font-family: 'League Spartan', sans-serif; font-weight: 700; text-transform: uppercase; }

[data-part=sidebar] h2 { font-size: 20px; line-height: 1.15; letter-spacing: 1.6px; color: #323b4c; padding-bottom: 5px; border-bottom: 1.5px solid #323b4c; margin-bottom: 8px; }
[data-part=sidebar] [data-part=icon] { display: none; }
[data-part=sidebar] > section { margin-bottom: 14px; }
[data-part=sidebar] ul { list-style-position: outside; padding-left: 31px; }
[data-part=sidebar] li { font-weight: 700; font-size: 11.6px; line-height: 16.6px; break-inside: avoid; }
[data-part=sidebar] h3 { font-size: 12px; font-weight: 700; line-height: 16.6px; text-transform: uppercase; padding-left: 8px; }
[data-part=sidebar] p { margin-bottom: 4px; break-inside: avoid; }

[data-part=contact] ul { list-style: none; padding: 4px 0 0; }
[data-part=contact] li { display: flex; align-items: center; gap: 7px; font-weight: 400; font-size: 11px; line-height: 15px; margin-bottom: 4px; }
[data-part=contact] svg { flex: none; width: 13px; height: 13px; fill: #323b4c; }
[data-part=contact-item] span { min-width: 0; }

[data-part=main] [data-part=section] { position: relative; padding-left: 52px; margin-bottom: 14px; }
[data-part=main] [data-part=section]::before { content: ''; position: absolute; left: 12px; top: 28px; bottom: 0; width: 1.5px; background: #323b4c; }
[data-part=main] [data-part=icon] { position: absolute; left: 0; top: 0; width: 26px; height: 26px; border-radius: 50%; background: #323b4c; display: flex; align-items: center; justify-content: center; }
[data-part=main] [data-part=icon] svg { width: 15px; height: 15px; fill: #fff; }
[data-part=main] h2 { font-size: 12.5px; line-height: 14px; letter-spacing: 1.4px; padding: 5px 0 5px; border-bottom: 1.5px solid #323b4c; margin: 0 0 6px -3px; min-height: 26px; }
[data-part=main] p { line-height: 15px; break-inside: avoid; orphans: 2; widows: 2; }
[data-part=main] ul { padding-left: 15px; }
[data-part=main] li { font-size: 10.8px; line-height: 13.5px; break-inside: avoid; }
[data-part=main] h3 { font-size: 11.8px; margin-top: 4px; }
[data-part=main] > :last-child, [data-part=sidebar] > :last-child { margin-bottom: 0; }
[data-part=entry-head] { break-inside: avoid; break-after: avoid; }
[data-part=entry-meta] { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 10px; color: #555d66; font-size: 10.8px; }
[data-part=entry] { margin-bottom: 6px; }
[data-part=group] h3 { break-after: avoid; }
`;
