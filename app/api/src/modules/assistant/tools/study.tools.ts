import type { ToolDef } from './tool-def.js';

// Tools del estudio de mercado: cuatro leen y una propone (acción save_market_report).
export const STUDY_TOOLS: readonly ToolDef[] = [
  { id: 'get_market_study', risk: 'read', summary: 'da la cobertura del estudio (ofertas que cuentan, apartadas, fechas, fuentes y tasas), las cifras por categoría y el reparto por competencia', acceptance: false, permission: 'estudio.ver' },
  { id: 'get_most_offered', risk: 'read', summary: 'lista los productos con más ofertas, con su mínimo, mediana y máximo; también busca un producto por marca o modelo', acceptance: false, permission: 'estudio.ver' },
  { id: 'get_trends', risk: 'read', summary: 'da la mediana de hoy y su cambio frente a hace 7 y 30 días', acceptance: false, permission: 'estudio.ver' },
  { id: 'compare_product_market', risk: 'read', summary: 'compara nuestro precio en la tienda con la mediana de lo ofrecido para un producto', acceptance: false, permission: 'estudio.ver' },
  { id: 'save_market_report', risk: 'write', summary: 'propone guardar un informe de mercado ya enseñado en el chat (una persona lo confirma en una tarjeta; nada se guarda antes)', acceptance: false, permission: 'estudio.ver' },
];
