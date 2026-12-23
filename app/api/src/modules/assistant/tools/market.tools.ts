import type { ToolDef } from './tool-def.js';

// Tools de competencias, ofertas y emparejamiento: ocho leen y ocho crean una tarjeta
// (create_competitor, update_competitor, create_offer, match_offer y las cuatro que se llaman
// como su acción). «Eliminar» es siempre archivar, y se recupera. Ninguna lee
// contactos ni vendedores, y ninguna sirve para acordar precios con otra empresa.
export const MARKET_TOOLS: readonly ToolDef[] = [
  { id: 'search_competitors', risk: 'read', summary: 'busca competencias por nombre, provincia, marca o lo que venden', acceptance: false, permission: 'competidores.ver' },
  { id: 'get_competitor', risk: 'read', summary: 'da la ficha de una competencia: web, qué vende, sus canales y cuándo se leyeron (nunca sus contactos)', acceptance: false, permission: 'competidores.ver' },
  { id: 'search_offers', risk: 'read', summary: 'busca ofertas publicadas por la competencia, con su precio vigente, confianza y fecha', acceptance: false, permission: 'ofertas.ver' },
  { id: 'list_archived_offers', risk: 'read', summary: 'lista las ofertas archivadas, para poder recuperarlas', acceptance: false, permission: 'ofertas.ver' },
  { id: 'get_offer', risk: 'read', summary: 'da una oferta completa: precio, condición, enlace, últimos precios y producto con el que está unida', acceptance: false, permission: 'ofertas.ver' },
  { id: 'get_price_history', risk: 'read', summary: 'da los precios que ha tenido una oferta, con su fecha y la tasa usada', acceptance: false, permission: 'ofertas.ver' },
  { id: 'list_match_queue', risk: 'read', summary: 'lista las ofertas que aún no están unidas a un producto, con las sugerencias del sistema', acceptance: false, permission: 'ofertas.ver' },
  { id: 'suggest_matches', risk: 'read', summary: 'da, para una oferta, los productos que podrían ser el mismo, por qué y qué comprobar', acceptance: false, permission: 'ofertas.ver' },
  { id: 'propose_competitor', risk: 'write', summary: 'propone añadir una competencia (una persona la confirma en una tarjeta; nada se guarda antes)', acceptance: false, permission: 'competidores.editar' },
  { id: 'update_competitor', risk: 'write', summary: 'propone cambiar la ficha de una competencia (una persona lo confirma en una tarjeta; nada se guarda antes)', acceptance: false, permission: 'competidores.editar' },
  { id: 'propose_archive_competitor', risk: 'write', summary: 'propone archivar o recuperar una competencia (una persona lo confirma en una tarjeta; no se borra nada)', acceptance: false, permission: 'competidores.editar' },
  { id: 'propose_offer', risk: 'write', summary: 'propone anotar una oferta con su precio (una persona la confirma en una tarjeta; nada se guarda antes)', acceptance: false, permission: 'ofertas.editar' },
  { id: 'propose_offer_update', risk: 'write', summary: 'propone corregir una oferta: precio, confianza, nota o si sigue disponible (una persona lo confirma en una tarjeta)', acceptance: false, permission: 'ofertas.editar' },
  { id: 'propose_archive_offer', risk: 'write', summary: 'propone archivar o recuperar una oferta (una persona lo confirma en una tarjeta; conserva su historial)', acceptance: false, permission: 'ofertas.editar' },
  { id: 'propose_match', risk: 'write', summary: 'propone unir una oferta con una marca y modelo equivalente (una persona lo confirma en una tarjeta)', acceptance: false, permission: 'ofertas.editar' },
  { id: 'propose_match_rejection', risk: 'write', summary: 'propone rechazar una unión sugerida entre una oferta y una marca y modelo (una persona lo confirma en una tarjeta)', acceptance: false, permission: 'ofertas.editar' },
];
