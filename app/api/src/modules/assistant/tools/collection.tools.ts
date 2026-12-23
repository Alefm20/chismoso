import type { ToolDef } from './tool-def.js';

// Tools de recogida de precios: cinco leen y tres crean una tarjeta (acción start_collection y las dos que se llaman como su tool).
// Las de recetas (leer una página, guardar, probar y activar) están en recipes.tools.ts.
export const COLLECTION_TOOLS: readonly ToolDef[] = [
  { id: 'list_channels', risk: 'read', summary: 'lista los canales con su estado, su salud, la última lectura y la próxima', acceptance: false, permission: 'canales.ver' },
  { id: 'list_archived_channels', risk: 'read', summary: 'lista los canales archivados, para poder recuperarlos', acceptance: false, permission: 'canales.ver' },
  { id: 'list_runs', risk: 'read', summary: 'lista las lecturas de precios, primero las más recientes, y si terminaron bien', acceptance: false, permission: 'ejecuciones.ver' },
  { id: 'get_run', risk: 'read', summary: 'da una lectura: cuánto leyó, qué cambió y por qué falló', acceptance: false, permission: 'ejecuciones.ver' },
  { id: 'get_recipe', risk: 'read', summary: 'da la receta aprobada con la que se lee un canal (solo si la persona puede ver recetas)', acceptance: false, permission: 'canales.ver' },
  { id: 'trigger_collection', risk: 'write', summary: 'propone leer un canal ahora (una persona lo confirma en una tarjeta; nada se lee antes)', acceptance: false, permission: 'ejecuciones.lanzar' },
  { id: 'propose_channel_update', risk: 'write', summary: 'propone pausar o reanudar un canal, o cambiar su hora de lectura (una persona lo confirma en una tarjeta)', acceptance: false, permission: 'canales.gestionar' },
  { id: 'propose_archive_channel', risk: 'write', summary: 'propone archivar o recuperar un canal (una persona lo confirma en una tarjeta; sus ofertas se conservan)', acceptance: false, permission: 'canales.gestionar' },
];
