import type { ToolDef } from './tool-def.js';

// Tools de recetas de lectura de sitios: una lee una página, dos trabajan con borradores (que
// no se usan hasta que una persona los aprueba) y dos crean una tarjeta (acciones
// activate_recipe y create_web_channel). Ninguna activa nada.
export const RECIPES_TOOLS: readonly ToolDef[] = [
  { id: 'read_page', risk: 'read', summary: 'lee una página pública y la resume para escribir una receta (respeta robots.txt; no sirve para dar precios)', acceptance: false, permission: 'canales.gestionar' },
  { id: 'save_recipe_draft', risk: 'write', summary: 'guarda un borrador de la receta de un canal (no se lee nada con él hasta que una persona lo apruebe)', acceptance: false, permission: 'canales.gestionar' },
  { id: 'test_recipe', risk: 'write', summary: 'prueba un borrador: lee una muestra de la web y dice si vale (no guarda ofertas ni precios)', acceptance: false, permission: 'canales.gestionar' },
  { id: 'propose_recipe_activation', risk: 'write', summary: 'propone activar una receta ya probada (una persona con permiso para aprobar recetas lo confirma en una tarjeta)', acceptance: false, permission: 'canales.gestionar' },
  { id: 'propose_web_channel', risk: 'write', summary: 'propone seguir una web nueva, con la hora de su lectura diaria (una persona lo confirma en una tarjeta)', acceptance: false, permission: 'canales.gestionar' },
];
