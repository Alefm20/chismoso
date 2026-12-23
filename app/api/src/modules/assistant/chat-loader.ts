import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCOPE_KEYS, type ScopeKey } from './scopes/scope-keys.js';
import { CHAT_SKILLS, SKILL_AREAS, type SkillName } from './scopes/scope-skills.js';
import { HOOK_IDS } from './hooks/index.js';
import { TOOL_CATALOG } from './tools/tool-catalog.js';

// Un chat por pantalla: chat/<carpeta>/system-prompt.md. El frontmatter
// declara qué usa la pantalla (tools, skills, hooks, web, rutas, sugerencias) y el
// cuerpo es su propósito, que va al prompt de sistema. Valores en JSON (que
// también es YAML válido): `skills: ["a","b"]`, o `"*"` para todas (en skills,
// las del chat: las de segundo plano solo las usa el worker).
// Las reglas comunes a todos los chats están en chat/_base.md.

export const CHAT_DIR = fileURLToPath(new URL('./chat/', import.meta.url));

export interface ChatDef {
  key: ScopeKey;
  /** Carpeta en chat/ (el chat `all` vive en `assistant`). */
  dir: string;
  label: string;
  paths: readonly string[];
  /** Propósito de la pantalla: cuerpo del system-prompt.md. */
  purpose: string;
  web: boolean;
  /** Ids de tools del catálogo, en el orden del catálogo. */
  tools: readonly string[];
  skills: readonly SkillName[];
  hooks: readonly string[];
  suggestions: readonly string[];
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;

export function parseChatFile(text: string, where: string): Record<string, unknown> & { body: string } {
  const m = FRONTMATTER.exec(text);
  if (!m) throw new Error(`${where}: falta el frontmatter (---)`);
  const out: Record<string, unknown> = {};
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const kv = /^([a-zA-Z]+):\s*(.+)$/.exec(line);
    if (!kv) throw new Error(`${where}: línea de frontmatter no válida: ${line}`);
    try {
      out[kv[1]] = JSON.parse(kv[2]);
    } catch {
      throw new Error(`${where}: el valor de «${kv[1]}» no es JSON`);
    }
  }
  return { ...out, body: m[2].trim() };
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function toChat(dir: string, raw: Record<string, unknown> & { body: string }, knownHooks: readonly string[]): ChatDef {
  const where = `chat/${dir}/system-prompt.md`;
  const { key, label, paths, web, tools, skills, hooks, suggestions, body } = raw;
  if (typeof key !== 'string' || !(SCOPE_KEYS as readonly string[]).includes(key)) throw new Error(`${where}: key desconocida (${String(key)})`);
  if (typeof label !== 'string' || !label) throw new Error(`${where}: falta label`);
  if (!isStrings(paths) || !paths.length) throw new Error(`${where}: paths debe ser una lista de rutas`);
  if (typeof web !== 'boolean') throw new Error(`${where}: web debe ser true o false`);
  if (!isStrings(suggestions)) throw new Error(`${where}: suggestions debe ser una lista`);
  if (!body) throw new Error(`${where}: falta el propósito (cuerpo)`);

  // El orden lo fija el catálogo (el prompt lista las tools en ese orden).
  const catalog = TOOL_CATALOG.map((t) => t.id);
  let toolList: string[];
  if (tools === '*') toolList = catalog;
  else if (isStrings(tools)) {
    for (const t of tools) if (!catalog.includes(t)) throw new Error(`${where}: tool desconocida «${t}»`);
    toolList = catalog.filter((id) => tools.includes(id));
  } else throw new Error(`${where}: tools debe ser una lista o "*"`);

  let skillList: SkillName[];
  if (skills === '*') skillList = [...CHAT_SKILLS];
  else if (isStrings(skills)) {
    for (const s of skills) if (!Object.hasOwn(SKILL_AREAS, s)) throw new Error(`${where}: skill desconocida «${s}»`);
    skillList = skills;
  } else throw new Error(`${where}: skills debe ser una lista o "*"`);

  let hookList: string[];
  if (hooks === '*') hookList = [...knownHooks];
  else if (isStrings(hooks)) {
    for (const h of hooks) if (!knownHooks.includes(h)) throw new Error(`${where}: hook desconocido «${h}»`);
    hookList = hooks;
  } else throw new Error(`${where}: hooks debe ser una lista o "*"`);

  return { key: key as ScopeKey, dir, label, paths, purpose: body, web, tools: toolList, skills: skillList, hooks: hookList, suggestions };
}

/** Lee y valida todos los chats; falla si falta uno, se repite o una ruta está en dos. */
export function loadChats(root = CHAT_DIR, knownHooks: readonly string[] = HOOK_IDS): ChatDef[] {
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => d.name);
  const chats = dirs.map((dir) => {
    const file = join(root, dir, 'system-prompt.md');
    return toChat(dir, parseChatFile(readFileSync(file, 'utf8'), `chat/${dir}/system-prompt.md`), knownHooks);
  });
  const byKey = new Map<ScopeKey, ChatDef>();
  for (const c of chats) {
    if (byKey.has(c.key)) throw new Error(`chat «${c.key}» definido dos veces (${byKey.get(c.key)!.dir} y ${c.dir})`);
    byKey.set(c.key, c);
  }
  const missing = SCOPE_KEYS.filter((k) => !byKey.has(k));
  if (missing.length) throw new Error(`faltan chats: ${missing.join(', ')}`);
  const paths = chats.flatMap((c) => c.paths);
  const dup = paths.find((p, i) => paths.indexOf(p) !== i);
  if (dup) throw new Error(`la ruta ${dup} está en dos chats`);
  // Orden estable: el de SCOPE_KEYS.
  return SCOPE_KEYS.map((k) => byKey.get(k)!);
}

/** Reglas comunes (chat/_base.md), con {{purpose}}, {{web}} y {{tools}}. */
export function loadBaseTemplate(root = CHAT_DIR): string {
  return readFileSync(join(root, '_base.md'), 'utf8').replace(/\r?\n$/, '');
}

// Skills del asistente: src/assistant/skills/<skill>/SKILL.md. `claude
// --plugin-dir` exige un plugin por carpeta, así que al arrancar se monta en
// un directorio temporal la estructura de siempre (skills/ y plugins/<área>/)
// con un plugin por área: los ids de skill (`chismoso-<área>:<skill>`) no cambian.
// Sin skills registradas la raíz queda vacía y no se carga ningún plugin.
// Cada proceso (API, worker, otra instancia) monta el suyo con mkdtemp: nunca
// se borra un directorio que otro `claude -p` en marcha pueda estar leyendo.
export const SKILLS_DIR = fileURLToPath(new URL('./skills/', import.meta.url));

/** Hay alguna skill con plan.md: sin ella no se puede proponer ningún plan. */
export function hasPlanTemplates(source = SKILLS_DIR): boolean {
  return Object.keys(SKILL_AREAS).some((skill) => existsSync(join(source, skill, 'plan.md')));
}

const AREA_DESCRIPTIONS: Record<string, string> = {
  mercado: 'Skills de mercado de Chismoso para el chat del dashboard.',
  'segundo-plano': 'Skills de Chismoso que solo se ejecutan en segundo plano.',
};

/** Monta los plugins de skills en un directorio nuevo y devuelve su raíz. */
export function buildSkillPlugins(source = SKILLS_DIR, target = mkdtempSync(join(tmpdir(), 'chismoso-skill-plugins-'))): string {
  for (const [skill, area] of Object.entries(SKILL_AREAS)) {
    const from = join(source, skill);
    if (!existsSync(join(from, 'SKILL.md'))) continue;
    cpSync(from, join(target, 'skills', skill), { recursive: true, dereference: true });
    cpSync(from, join(target, 'plugins', area, 'skills', skill), { recursive: true, dereference: true });
    const manifest = join(target, 'plugins', area, '.claude-plugin', 'plugin.json');
    if (!existsSync(manifest)) {
      mkdirSync(dirname(manifest), { recursive: true });
      writeFileSync(
        manifest,
        `${JSON.stringify({ name: `chismoso-${area}`, version: '0.1.0', description: AREA_DESCRIPTIONS[area] ?? '' }, null, 2)}\n`,
      );
    }
  }
  return target;
}

let builtPlugins: string | undefined;

/**
 * Raíz de plugins de skills según ASSISTANT_PLUGIN_DIR: sin definir = las
 * skills de la API (montadas una vez por proceso); vacía = sin skills; otra
 * ruta = esa (relativa a la raíz de la API).
 */
export function resolveSkillPluginRoot(configured: string | undefined): string | undefined {
  if (configured === undefined) return (builtPlugins ??= buildSkillPlugins());
  if (!configured) return undefined;
  return resolve(process.cwd(), configured);
}
