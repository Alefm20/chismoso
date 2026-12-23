import { toolDef, type ToolDef } from '../tools/tool-catalog.js';
import { SCOPE_KEYS, type ScopeKey } from './scope-keys.js';
import { skillView, type SkillName, type SkillView } from './scope-skills.js';
import { loadChats } from '../chat-loader.js';

export interface ScopeDef {
  key: ScopeKey;
  label: string;
  // Rutas del dashboard que resuelven a este ámbito. Coincide la ruta exacta
  // o un subnivel (`/profile` cubre `/profile/stack`); `/` solo coincide exacta.
  paths: readonly string[];
  // Una frase: qué puede hacer el asistente aquí. Va al prompt del ámbito.
  purpose: string;
  // WebSearch/WebFetch y skills del plugin: solo donde aportan (cuestan tokens).
  web: boolean;
  skills: readonly SkillName[];
  // Acciones predefinidas del chat flotante en esta página.
  suggestions: readonly string[];
}

// Los chats por pantalla viven en chat/<carpeta>/system-prompt.md (ver chat-loader).
const CHATS = loadChats();

export const SCOPES: readonly ScopeDef[] = CHATS.map(({ key, label, paths, purpose, web, skills, suggestions }) => ({
  key,
  label,
  paths,
  purpose,
  web,
  skills,
  suggestions,
}));

const BY_KEY = new Map(SCOPES.map((s) => [s.key, s]));

export function scopeDef(key: ScopeKey): ScopeDef {
  return BY_KEY.get(key) as ScopeDef;
}

// Ámbito para una sesión cuyo ámbito guardado ya no existe: solo lectura y sin web.
const FALLBACK_SCOPE: ScopeKey = 'summary';

/** Ámbito con el que corre una sesión guardada. Uno retirado nunca gana permisos. */
export function sessionScope(stored: string): ScopeKey {
  return (SCOPE_KEYS as readonly string[]).includes(stored) ? (stored as ScopeKey) : FALLBACK_SCOPE;
}

/**
 * Skills que el ámbito carga de verdad. `available` sale de la configuración de
 * la API (hay plugin con skills): prompt, tools y «/skill» dependen de esto.
 */
export function scopeSkills(key: ScopeKey, available: boolean): readonly SkillName[] {
  return available ? scopeDef(key).skills : [];
}

export interface ScopeView extends Omit<ScopeDef, 'skills'> {
  skills: SkillView[];
  tools: string[];
}

/**
 * Vista pública (GET /assistant/scopes): el ámbito con los ids de sus tools y
 * sus skills. Sin `pluginDir` no se carga ninguna, así que no se ofrecen.
 */
export function scopeViews(pluginDir?: string): ScopeView[] {
  return SCOPES.map((s) => ({
    ...s,
    skills: pluginDir ? scopeSkills(s.key, true).map((name) => skillView(pluginDir, name)) : [],
    tools: toolsForScope(s.key).map((t) => t.id),
  }));
}

const TOOLS_BY_SCOPE = new Map(CHATS.map((c) => [c.key, c.tools.map((id) => toolDef(id) as ToolDef)]));

/** Tools de un ámbito (las que declara su chat), en el orden del catálogo. */
export function toolsForScope(key: ScopeKey): readonly ToolDef[] {
  return TOOLS_BY_SCOPE.get(key) as ToolDef[];
}
