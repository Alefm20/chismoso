// Claves de ámbito del asistente. Un ámbito = prompt + tools + modelo por
// defecto. Cada página del dashboard resuelve a uno; `all` es la página
// completa del chat (todas las tools del sistema).
export const SCOPE_KEYS = [
  'all',
  'summary',
  'profile',
  'opportunities',
  'companies',
  'search',
  'applications',
  'communications',
  'agent',
  'settings',
] as const;

export type ScopeKey = (typeof SCOPE_KEYS)[number];
