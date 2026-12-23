import type { AssistantSuggestion } from "./assistant-types";

/** Algo que se le puede pedir al asistente. `prompt` se escribe en el cuadro para que la persona lo complete y lo envíe. */
export interface AssistantAction extends AssistantSuggestion {
  /** Basta con tener una para que la acción se ofrezca. */
  tools: readonly string[];
}

export interface AssistantTopic {
  label: string;
  /** Está en todas las pantallas: no compite con los temas propios de cada una. */
  common?: boolean;
  actions: readonly AssistantAction[];
}

/** Lo que ofrece el chat vacío, por temas. Una tool nueva necesita su acción aquí y su línea en `TOOL_LABEL`. */
export const ASSISTANT_TOPICS: readonly AssistantTopic[] = [
  {
    label: "Competencias",
    actions: [
      { label: "Ver las competencias", prompt: "¿Qué competencias seguimos y qué sabemos de cada una?", tools: ["search_competitors", "get_competitor"] },
      { label: "Añadir una competencia", prompt: "Quiero añadir una competencia. Se llama ", tools: ["propose_competitor"] },
      { label: "Cambiar los datos de una competencia", prompt: "Quiero cambiar los datos de esta competencia: ", tools: ["update_competitor"] },
      { label: "Archivar una competencia", prompt: "Quiero archivar esta competencia: ", tools: ["propose_archive_competitor"] },
    ],
  },
  {
    label: "Ofertas y precios",
    actions: [
      { label: "Buscar ofertas", prompt: "Busca las ofertas que hay de ", tools: ["search_offers", "get_offer", "list_archived_offers"] },
      { label: "Ver cómo cambió un precio", prompt: "Enséñame cómo ha cambiado el precio de ", tools: ["get_price_history"] },
      { label: "Anotar un precio que vi", prompt: "Quiero anotar un precio que vi: ", tools: ["propose_offer"] },
      { label: "Corregir o archivar una oferta", prompt: "Quiero corregir o archivar esta oferta: ", tools: ["propose_offer_update", "propose_archive_offer"] },
      { label: "Revisar ofertas sin emparejar", prompt: "¿Qué ofertas están sin emparejar y a qué productos se parecen?", tools: ["list_match_queue", "suggest_matches"] },
      { label: "Unir una oferta con un producto", prompt: "Ayúdame a unir con su producto, o a descartar, esta oferta: ", tools: ["propose_match", "propose_match_rejection"] },
    ],
  },
  {
    label: "Nuestros productos",
    actions: [
      { label: "Buscar un producto", prompt: "Busca entre nuestros productos ", tools: ["search_products", "get_product", "list_product_categories", "list_archived_products"] },
      { label: "Añadir un producto", prompt: "Quiero añadir un producto: ", tools: ["propose_product"] },
      { label: "Cambiar un producto", prompt: "Quiero cambiar los datos de este producto: ", tools: ["propose_product_update"] },
      { label: "Archivar un producto", prompt: "Quiero archivar este producto: ", tools: ["propose_archive_product"] },
      { label: "Ver cómo va la tienda", prompt: "¿Se leyó hoy la tienda TioDomin y hubo algún problema?", tools: ["get_store_status"] },
      { label: "Buscar en la tienda", prompt: "Busca en la tienda TioDomin ", tools: ["search_store_products"] },
      { label: "Ver la evolución en la tienda", prompt: "Enséñame cómo han cambiado en la tienda el precio y las existencias de ", tools: ["get_store_product_history"] },
      { label: "Leer la tienda ahora", prompt: "Quiero que se lea ahora la tienda TioDomin.", tools: ["trigger_store_sync"] },
    ],
  },
  {
    label: "Lectura de webs",
    actions: [
      { label: "Ver cómo van las lecturas", prompt: "¿Cómo van las lecturas de precios y qué canales tienen problemas?", tools: ["list_channels", "list_runs", "get_run", "get_recipe", "list_archived_channels"] },
      { label: "Leer un canal ahora", prompt: "Quiero que se lea ahora este canal: ", tools: ["trigger_collection"] },
      { label: "Seguir una web nueva", prompt: "Quiero seguir los precios de esta web: ", tools: ["propose_web_channel"] },
      { label: "Preparar la lectura de una web", prompt: "Prepara y prueba cómo leer los precios de esta página: ", tools: ["read_page", "save_recipe_draft", "test_recipe"] },
      { label: "Activar una receta de lectura", prompt: "Quiero activar la receta de lectura de este canal: ", tools: ["propose_recipe_activation"] },
      { label: "Pausar, cambiar o archivar un canal", prompt: "Quiero pausar, cambiar o archivar este canal: ", tools: ["propose_channel_update", "propose_archive_channel"] },
    ],
  },
  {
    label: "Mercado",
    actions: [
      { label: "Ver el estudio de mercado", prompt: "Explícame cómo está el mercado ahora.", tools: ["get_market_study"] },
      { label: "Ver lo más ofrecido", prompt: "¿Qué es lo que más se ofrece ahora en el mercado?", tools: ["get_most_offered"] },
      { label: "Ver si suben o bajan los precios", prompt: "¿Qué precios suben y cuáles bajan en el mercado?", tools: ["get_trends"] },
      { label: "Comparar un producto con el mercado", prompt: "Compara con el mercado nuestro precio de ", tools: ["compare_product_market"] },
      { label: "Guardar un informe", prompt: "Prepara y guarda un informe del mercado de ", tools: ["save_market_report"] },
    ],
  },
  {
    label: "Tasas",
    actions: [
      { label: "Consultar una tasa", prompt: "¿A cuánto está hoy el dólar?", tools: ["list_rate_series", "get_rate"] },
      { label: "Convertir un importe", prompt: "Convierte a CUP este importe: ", tools: ["convert_amount"] },
      { label: "Registrar una tasa", prompt: "Quiero registrar la tasa de hoy: ", tools: ["propose_rate"] },
    ],
  },
  {
    label: "Avisos y agentes",
    actions: [
      { label: "Ver qué cambió y qué está pendiente", prompt: "¿Qué cambió y qué tengo pendiente?", tools: ["get_summary"] },
      { label: "Leer mis avisos", prompt: "¿Qué avisos tengo sin leer y cuál es el más urgente?", tools: ["list_notifications"] },
      { label: "Ver los agentes programados", prompt: "¿Qué agentes programados hay y cuándo trabajan?", tools: ["list_scheduled_agents"] },
      { label: "Programar un agente", prompt: "Quiero programar un agente que ", tools: ["propose_scheduled_agent"] },
    ],
  },
  {
    label: "Accesos y auditoría",
    actions: [
      { label: "Ver quién tiene acceso", prompt: "¿Quién tiene acceso y con qué rol?", tools: ["list_users"] },
      { label: "Buscar en la auditoría", prompt: "Busca en la auditoría quién cambió ", tools: ["search_audit"] },
    ],
  },
  {
    label: "Memoria y planes",
    common: true,
    actions: [
      { label: "Consultar la memoria", prompt: "¿Qué recuerdas sobre ", tools: ["knowledge_context", "knowledge_neighbors"] },
      { label: "Guardar algo en la memoria", prompt: "Recuerda que ", tools: ["propose_knowledge"] },
      { label: "Corregir la memoria", prompt: "Quiero corregir esto que recuerdas: ", tools: ["propose_knowledge_update"] },
      { label: "Preparar un plan de trabajo", prompt: "Prepara un plan de trabajo para ", tools: ["propose_plan"] },
      { label: "Ver cómo van los planes", prompt: "¿Cómo van los planes en marcha?", tools: ["list_active_plans", "get_plan_status", "get_plan_step_log"] },
      { label: "Cancelar un plan", prompt: "Quiero cancelar este plan: ", tools: ["propose_cancel_plan"] },
    ],
  },
];

/**
 * Los temas de una pantalla para esta persona (`tools` ya viene filtrado por sus permisos).
 * Los comunes van al final, y no salen si la pantalla tiene un solo tema propio.
 * Una tool sin acción no sale: nunca se enseña su nombre interno.
 */
export function topicsFor(tools: readonly string[]): AssistantTopic[] {
  const has = new Set(tools);
  const topics = ASSISTANT_TOPICS.map((t) => ({ ...t, actions: t.actions.filter((a) => a.tools.some((id) => has.has(id))) })).filter(
    (t) => t.actions.length > 0,
  );
  const own = topics.filter((t) => !t.common);
  return own.length === 1 ? own : topics;
}
