import type { ToolDef } from './tool-def.js';

// Tools de la tienda TioDomin: tres leen lo que ya guardó la lectura diaria y una crea una
// tarjeta (acción start_store_sync). Ninguna llama a la tienda ni escribe en ella.
export const STORE_TOOLS: readonly ToolDef[] = [
  { id: 'get_store_status', risk: 'read', summary: 'dice si la tienda está conectada, cuándo se leyó y qué falló', acceptance: false, permission: 'tienda.ver' },
  { id: 'search_store_products', risk: 'read', summary: 'busca productos de nuestra tienda TioDomin con precio, existencias y vendidos de la última lectura', acceptance: false, permission: 'tienda.ver' },
  { id: 'get_store_product_history', risk: 'read', summary: 'da el precio, las existencias y los vendidos de un producto de la tienda día a día', acceptance: false, permission: 'tienda.ver' },
  // Configurar la tienda está vetado al asistente: la pide quien la ve y la confirma quien la configura.
  { id: 'trigger_store_sync', risk: 'write', summary: 'propone leer la tienda ahora (la confirma en una tarjeta quien puede configurar la tienda)', acceptance: false, permission: 'tienda.ver' },
];
