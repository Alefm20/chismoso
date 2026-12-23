// Solo para tests: tabla «Pantallas y sus asistentes» del plan maestro (REQ-110).
// Una fila por ámbito: carpeta en chat/, rutas, tools propias y skills (existan ya o no).
export interface PlanRow {
  dir: string;
  paths: string[];
  /** "*" = todas. */
  own: string[] | '*';
  /** "*" = todas las del chat. */
  skills: string[] | '*';
  /** Con búsqueda en Internet. */
  web?: true;
}

export const PLAN_TABLE: Record<string, PlanRow> = {
  all: { dir: 'assistant', paths: ['/assistant'], own: '*', skills: '*', web: true },
  summary: { dir: 'summary', paths: ['/'], own: ['system_health', 'get_summary', 'list_notifications', 'list_runs'], skills: [] },
  notifications: { dir: 'notifications', paths: ['/notifications'], own: ['list_notifications', 'get_run', 'get_competitor'], skills: [] },
  study: {
    dir: 'study',
    paths: ['/market'],
    own: ['get_market_study', 'get_most_offered', 'get_trends', 'compare_product_market', 'save_market_report', 'search_competitors'],
    skills: ['estudio-de-mercado', 'comparar-producto'],
    web: true,
  },
  competitors: {
    dir: 'competitors',
    paths: ['/competitors'],
    own: [
      'search_competitors', 'get_competitor', 'propose_competitor', 'update_competitor', 'propose_archive_competitor', 'search_offers', 'get_price_history',
      'list_channels', 'read_page', 'save_recipe_draft', 'test_recipe', 'propose_recipe_activation', 'propose_web_channel',
    ],
    skills: ['investigar-competidor', 'analizar-competencia', 'crear-receta'],
    web: true,
  },
  offers: { dir: 'offers', paths: ['/offers'], own: ['search_offers', 'list_archived_offers', 'get_offer', 'get_price_history', 'propose_offer', 'propose_offer_update', 'propose_archive_offer', 'convert_amount'], skills: ['comparar-producto'] },
  matching: { dir: 'matching', paths: ['/matching'], own: ['list_match_queue', 'suggest_matches', 'propose_match', 'propose_match_rejection', 'search_products', 'get_offer'], skills: ['emparejar-productos'] },
  products: {
    dir: 'products',
    paths: ['/products'],
    own: [
      'search_products', 'list_archived_products', 'get_product', 'list_product_categories', 'propose_product', 'propose_product_update', 'propose_archive_product',
      'compare_product_market', 'search_store_products',
    ],
    skills: ['comparar-producto'],
  },
  collection: {
    dir: 'collection',
    paths: ['/collection'],
    own: [
      'list_channels', 'list_archived_channels', 'list_runs', 'get_run', 'get_recipe', 'trigger_collection', 'propose_channel_update', 'propose_archive_channel', 'read_page', 'save_recipe_draft',
      'test_recipe', 'propose_recipe_activation', 'propose_web_channel',
    ],
    skills: ['recoger-precios', 'crear-receta'],
    web: true,
  },
  rates: { dir: 'rates', paths: ['/rates'], own: ['list_rate_series', 'get_rate', 'convert_amount', 'propose_rate'], skills: [] },
  agent: { dir: 'agent', paths: ['/agent'], own: ['list_scheduled_agents', 'propose_scheduled_agent', 'list_runs', 'get_run'], skills: [] },
  settings: { dir: 'settings', paths: ['/settings'], own: ['system_health'], skills: [] },
  store: {
    dir: 'store',
    paths: ['/settings/tiodomin'],
    own: ['get_store_status', 'search_store_products', 'get_store_product_history', 'trigger_store_sync'],
    skills: ['revisar-tiodomin'],
  },
  users: { dir: 'users', paths: ['/settings/users', '/settings/roles'], own: ['list_users'], skills: [] },
  audit: { dir: 'audit', paths: ['/audit'], own: ['search_audit', 'list_users'], skills: [] },
};

/** Tools generales: las tienen todas las pantallas. */
export const PLAN_COMMON_TOOLS = [
  'knowledge_context', 'knowledge_neighbors', 'propose_knowledge', 'propose_knowledge_update', 'propose_plan',
  'list_active_plans', 'get_plan_status', 'get_plan_step_log', 'propose_cancel_plan',
];

/** Lo único que ve una conversación cuya pantalla ya no existe. */
export const RETIRED_TOOLS = ['knowledge_context', 'knowledge_neighbors', 'list_active_plans', 'get_plan_status'];
