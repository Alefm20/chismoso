import type { ToolDef } from './tool-def.js';

// Tools de recogida de precios: cuatro leen y una crea una tarjeta (acción start_collection).
// Las de recetas (leer una página, guardar, probar y activar) están en recipes.tools.ts.
export const COLLECTION_TOOLS: readonly ToolDef[] = [
  { id: 'list_channels', risk: 'read', summary: 'lista los canales con su estado, su salud, la última lectura y la próxima', acceptance: false, permission: 'canales.ver' },
  { id: 'list_runs', risk: 'read', summary: 'lista las lecturas de precios, primero las más recientes, y si terminaron bien', acceptance: false, permission: 'ejecuciones.ver' },
  { id: 'get_run', risk: 'read', summary: 'da una lectura: cuánto leyó, qué cambió y por qué falló', acceptance: false, permission: 'ejecuciones.ver' },
  { id: 'get_recipe', risk: 'read', summary: 'da la receta aprobada con la que se lee un canal (solo si la persona puede ver recetas)', acceptance: false, permission: 'canales.ver' },
  { id: 'trigger_collection', risk: 'write', summary: 'propone leer un canal ahora (una persona lo confirma en una tarjeta; nada se lee antes)', acceptance: false, permission: 'ejecuciones.lanzar' },
];
