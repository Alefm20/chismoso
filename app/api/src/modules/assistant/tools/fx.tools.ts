import type { ToolDef } from './tool-def.js';

// Tools de tasas de cambio: tres leen y una propone (acción save_rate).
export const FX_TOOLS: readonly ToolDef[] = [
  { id: 'list_rate_series', risk: 'read', summary: 'lista las series de tasas, cuál se usa para Importación, Ventas y Mercado, y el día de hoy', acceptance: false, permission: 'tasas.ver' },
  { id: 'get_rate', risk: 'read', summary: 'da la tasa de una serie en un día, con la fecha de la que es', acceptance: false, permission: 'tasas.ver' },
  { id: 'convert_amount', risk: 'read', summary: 'convierte un importe de una moneda a otra con la tasa de un día; di siempre la serie y la fecha de la tasa', acceptance: false, permission: 'tasas.ver' },
  { id: 'propose_rate', risk: 'write', summary: 'propone registrar o corregir la tasa de un día (una persona la confirma en una tarjeta; nada se guarda antes)', acceptance: false, permission: 'tasas.editar' },
];
