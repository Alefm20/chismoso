import type { AutonomyPolicies } from '../../../core/system-settings/system-settings.schemas.js';
import { allowedTools } from '../tools/allowed-tools.js';
import { toolDef, type ToolDef } from '../tools/tool-catalog.js';
import { SCOPE_KEYS, type ScopeKey } from './scope-keys.js';
import { skillView, type SkillName, type SkillView } from './scope-skills.js';
import { loadChats } from '../chat-loader.js';

/**
 * Conversación guardada de una pantalla que ya no existe. No es un ámbito más: no
 * está en SCOPE_KEYS, no se publica ni se puede pedir. Es el valor que dejó la
 * migración retirar_dominio_empleo, y en él cae también cualquiera desconocido.
 */
export const RETIRED_SCOPE = 'retirada';

/** Ámbito con el que puede correr una conversación guardada. */
export type SessionScope = ScopeKey | typeof RETIRED_SCOPE;

export interface ScopeDef {
  key: SessionScope;
  label: string;
  // Rutas del dashboard que resuelven a este ámbito. Coincide la ruta exacta
  // o un subnivel (`/products` cubre `/products/123`); `/` solo coincide exacta.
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

// Mínimo privilegio: lista fija y solo de lectura. No crece con las tools nuevas.
const RETIRED_TOOL_IDS = ['knowledge_context', 'knowledge_neighbors', 'list_active_plans', 'get_plan_status'];
const RETIRED: ScopeDef = {
  key: RETIRED_SCOPE,
  label: 'Pantalla retirada',
  paths: [],
  purpose:
    'Esta conversación es de una pantalla que ya no existe en Chismoso. Dilo si te piden algo de ella. Aquí solo puedes consultar la memoria y los planes; para cualquier otra cosa, sugiere abrir una conversación nueva en la pantalla que corresponda.',
  web: false,
  skills: [],
  suggestions: [],
};

const BY_KEY = new Map<SessionScope, ScopeDef>([...SCOPES, RETIRED].map((s) => [s.key, s]));

export function scopeDef(key: SessionScope): ScopeDef {
  return BY_KEY.get(key) as ScopeDef;
}

/** Ámbito con el que corre una sesión guardada. Uno retirado o desconocido solo lee. */
export function sessionScope(stored: string): SessionScope {
  return (SCOPE_KEYS as readonly string[]).includes(stored) ? (stored as ScopeKey) : RETIRED_SCOPE;
}

/**
 * Skills que el ámbito carga de verdad. `available` sale de la configuración de
 * la API (hay plugin con skills): prompt, tools y «/skill» dependen de esto.
 */
export function scopeSkills(key: SessionScope, available: boolean): readonly SkillName[] {
  return available ? scopeDef(key).skills : [];
}

export interface ScopeView extends Omit<ScopeDef, 'skills'> {
  skills: SkillView[];
  tools: string[];
}

/**
 * Vista pública (GET /assistant/scopes): el ámbito con los ids de sus tools y
 * sus skills. Sin `pluginDir` no se carga ninguna, así que no se ofrecen. `tools`
 * dice cuáles tiene la persona en cada ámbito; por defecto, todas las suyas.
 */
export function scopeViews(pluginDir?: string, tools: (key: SessionScope) => readonly ToolDef[] = toolsForScope): ScopeView[] {
  return SCOPES.map((s) => ({
    ...s,
    skills: pluginDir ? scopeSkills(s.key, true).map((name) => skillView(pluginDir, name)) : [],
    tools: tools(s.key).map((t) => t.id),
  }));
}

const TOOLS_BY_SCOPE = new Map<SessionScope, ToolDef[]>([
  ...CHATS.map((c): [SessionScope, ToolDef[]] => [c.key, c.tools.map((id) => toolDef(id) as ToolDef)]),
  [RETIRED_SCOPE, RETIRED_TOOL_IDS.map((id) => toolDef(id) as ToolDef)],
]);

/** Todas las tools de un ámbito (las que declara su chat), en el orden del catálogo, las pueda usar la persona o no. */
export function toolsForScope(key: SessionScope): readonly ToolDef[] {
  return TOOLS_BY_SCOPE.get(key) as ToolDef[];
}

/** Las que tiene de verdad una persona en un ámbito: pantalla ∩ sus permisos ∩ política de autonomía. */
export function toolsFor(key: SessionScope, permissions: ReadonlySet<string>, policies?: AutonomyPolicies): ToolDef[] {
  return allowedTools(toolsForScope(key), permissions, policies);
}
