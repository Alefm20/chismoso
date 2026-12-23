import type { ToolDef } from './tool-def.js';

// Tools de productos: tres leen y dos proponen (acciones create_product y update_product).
export const CATALOG_TOOLS: readonly ToolDef[] = [
  { id: 'search_products', risk: 'read', summary: 'busca productos de la empresa, o marcas y modelos', acceptance: false, permission: 'catalogo.ver' },
  { id: 'get_product', risk: 'read', summary: 'da la ficha de un producto: SKU, existencias y datos de su marca y modelo', acceptance: false, permission: 'catalogo.ver' },
  { id: 'list_product_categories', risk: 'read', summary: 'lista los tipos de producto, sus categorías y qué datos pide cada tipo', acceptance: false, permission: 'catalogo.ver' },
  { id: 'propose_product', risk: 'write', summary: 'propone crear un producto y, si no existe, su marca y modelo (una persona lo confirma en una tarjeta; nada se guarda antes)', acceptance: false, permission: 'catalogo.editar' },
  { id: 'propose_product_update', risk: 'write', summary: 'propone cambiar SKU, nombre, existencias o marca y modelo de un producto (una persona lo confirma en una tarjeta)', acceptance: false, permission: 'catalogo.editar' },
];
