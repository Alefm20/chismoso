// Claves de ámbito del asistente. Un ámbito = prompt + tools + modelo por
// defecto. Cada pantalla resuelve al suyo (chat/<pantalla>/system-prompt.md);
// `all` es la página completa del chat (todas las tools del sistema).
export const SCOPE_KEYS = [
  'all',
  'summary',
  'notifications',
  'study',
  'competitors',
  'offers',
  'matching',
  'products',
  'collection',
  'rates',
  'agent',
  'settings',
  'store',
  'users',
  'audit',
] as const;

export type ScopeKey = (typeof SCOPE_KEYS)[number];
