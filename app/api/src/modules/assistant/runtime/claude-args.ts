import { assertNoExternal, type ToolDef } from '../tools/tool-catalog.js';
import { scopeDef, scopeSkills, toolsForScope, type SessionScope } from '../scopes/scope-registry.js';
import { READER_DENYLIST } from '../../collection/reader/safe-reader.js';
import { MCP_SERVER_NAME } from './mcp-tool-name.js';
import { WEB_SEARCH_GATE } from '../web-search/web-search-gate.js';
import { skillId, skillPluginDirs, type SkillName } from '../scopes/scope-skills.js';

// Construcción de argv/env para `claude -p` (DEC-041, DEC-020). Funciones
// puras para poder testearlas sin lanzar Claude.

// DEC-016/DEC-019: el asistente solo actúa vía la API (MCP de app/claude)
// y puede consultar la web donde el ámbito lo pide. Nada de Bash/Edit/Write;
// nunca envía.
export interface ScopeTooling {
  /** ids de las tools MCP de chismoso que ve este ámbito. */
  mcp: string[];
  /** Tools integradas de Claude Code (WebSearch, WebFetch, Skill). */
  builtin: string[];
  /** `--allowedTools` completo. */
  allowed: string[];
}

/** Herramientas exactas para una ejecución sin ámbito de página (worker autónomo). */
export interface ToolingOverride {
  tools: readonly ToolDef[];
  web: boolean;
  skills: readonly SkillName[];
}

export function scopeTooling(scope: SessionScope, skillsAvailable: boolean, override?: ToolingOverride): ScopeTooling {
  const tools = override ? override.tools : toolsForScope(scope);
  assertNoExternal(tools);
  const mcp = tools.map((t) => t.id);
  const web = (override ? override.web : scopeDef(scope).web) ? ['WebSearch', 'WebFetch'] : [];
  const available = override ? (skillsAvailable ? override.skills : []) : scopeSkills(scope, skillsAvailable);
  const builtin = [...web, ...(available.length ? ['Skill'] : [])];
  // En --allowedTools nunca `Skill` a secas: una regla por skill del ámbito.
  const skills = available.map((s) => `Skill(${skillId(s)})`);
  return { mcp, builtin, allowed: [...mcp.map((t) => `mcp__${MCP_SERVER_NAME}__${t}`), ...web, ...skills] };
}

// Aislamiento de la máquina de la persona: sin memoria automática ni skills
// internas de Claude Code. `design`, `plugin-authoring` y `doctor` sobreviven a
// disableBundledSkills y se apagan por nombre. Las reglas `Skill(...)` de
// --allowedTools no restringen: lo que limita las skills es qué se carga.
const ISOLATION_SETTINGS = {
  autoMemoryEnabled: false,
  disableBundledSkills: true,
  skillOverrides: { design: 'off', 'plugin-authoring': 'off', doctor: 'off' },
};

// WebFetch no pasa por nuestro lector (safe-reader): los sitios cuyos términos prohíben
// la lectura automática se deniegan aquí por dominio, y una regla deny gana a cualquier
// allow. `*.` delante cubre subdominios a cualquier nivel; al final, `*` es una sola
// etiqueta, y por eso van `.com` y `.com.do`. Exige Claude Code 2.1.172 o posterior.
// Los buscadores van también: abiertos con WebFetch, serían búsquedas sin contar.
const SEARCH_ENGINES = ['bing.com', 'duckduckgo.com', 'search.brave.com', 'search.yahoo.com', 'yandex.com', 'yandex.ru', 'baidu.com', 'ecosia.org', 'startpage.com', 'qwant.com'];
const DENIED_FETCHES = [
  ...[...READER_DENYLIST.suffixes, ...SEARCH_ENGINES].flatMap((s) => [s, `*.${s}`]),
  ...READER_DENYLIST.labels.flatMap((l) => [`${l}.*`, `*.${l}.*`, `${l}.*.*`, `*.${l}.*.*`]),
].map((domain) => `WebFetch(domain:${domain})`);

export interface ClaudeArgsInput {
  // No se pone en argv: va por stdin (ver claude-spawner). Un mensaje que
  // empiece por `--` se interpretaría como opción de `claude`.
  prompt: string;
  /** La entrada es JSON (mensaje con adjuntos). */
  streamInput?: boolean;
  systemPrompt: string;
  scope: SessionScope;
  /** Conversación: el MCP la adjunta a las propuestas para poder rastrearlas. */
  sessionId?: string;
  /** ID completo del modelo (catálogo de models/). */
  model: string;
  mcpServerPath: string;
  maxTurns: number;
  resumeSessionId?: string | null;
  pluginDir?: string;
  /** Opcional: sustituye las tools y skills del ámbito. Sin él, idéntico al chat. */
  tooling?: ToolingOverride;
  /** Reemplaza el prompt de sistema de Claude Code (--system-prompt). Por defecto se añade (--append-system-prompt). */
  replaceSystemPrompt?: boolean;
}

export function buildClaudeArgs(input: ClaudeArgsInput): string[] {
  const tooling = scopeTooling(input.scope, Boolean(input.pluginDir), input.tooling);
  // Los valores secretos del MCP se resuelven por expansión de variables de
  // entorno de Claude: la clave del plugin nunca aparece en argv (visible en
  // ps). El token dice por quién actúa el plugin; el resto del entorno de Claude no
  // le llega (CLAUDE_CODE_MCP_ALLOWLIST_ENV). CHISMOSO_TOOLS no es secreto: el servidor MCP solo registra esas tools
  // (sus definiciones no ocupan contexto en cada petición).
  const mcpConfig = {
    mcpServers: {
      [MCP_SERVER_NAME]: {
        command: process.execPath,
        args: [input.mcpServerPath],
        env: {
          API_URL: '${CHISMOSO_API_URL}',
          PLUGIN_CLIENT_KEY: '${PLUGIN_CLIENT_KEY}',
          CHISMOSO_AGENT_TOKEN: '${CHISMOSO_AGENT_TOKEN}',
          ANTHROPIC_API_KEY: '',
          CHISMOSO_TOOLS: tooling.mcp.join(','),
          ...(input.sessionId ? { CHISMOSO_SESSION_ID: input.sessionId } : {}),
        },
      },
    },
  };
  const args = [
    // Sin prompt posicional: `claude -p` lee el prompt de stdin.
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model',
    input.model,
    input.replaceSystemPrompt ? '--system-prompt' : '--append-system-prompt',
    input.systemPrompt,
    // cwd, entorno y git status pasan del prompt de sistema al primer mensaje:
    // el prefijo cacheado queda idéntico entre sesiones.
    '--exclude-dynamic-system-prompt-sections',
    // Sin tools MCP no se monta el servidor MCP; --strict-mcp-config impide cargar otros.
    ...(tooling.mcp.length ? ['--mcp-config', JSON.stringify(mcpConfig)] : []),
    '--strict-mcp-config',
    // Ni ajustes de usuario/proyecto/local: fuera sus skills, plugins y hooks.
    '--setting-sources',
    '',
    '--settings',
    JSON.stringify({
      ...ISOLATION_SETTINGS,
      ...(tooling.builtin.includes('WebFetch') ? { permissions: { deny: DENIED_FETCHES } } : {}),
      ...(tooling.builtin.includes('WebSearch') ? { hooks: WEB_SEARCH_GATE } : {}),
    }),
    '--tools',
    tooling.builtin.join(','),
    '--allowedTools',
    tooling.allowed.join(','),
    '--permission-mode',
    'dontAsk',
    '--max-turns',
    String(input.maxTurns),
  ];
  if (input.streamInput) args.push('--input-format', 'stream-json');
  if (input.resumeSessionId) args.push('--resume', input.resumeSessionId);
  // Skills de app/claude: solo los plugins de las áreas del ámbito.
  if (input.pluginDir) {
    const skills = input.tooling ? input.tooling.skills : scopeSkills(input.scope, true);
    for (const dir of skillPluginDirs(input.pluginDir, skills)) args.push('--plugin-dir', dir);
  }
  return args;
}

// Lista blanca: lo justo para que `claude` funcione y para que el MCP llame a la API.
// Con ANTHROPIC_API_KEY usa la clave de la empresa; sin ella, la suscripción del
// usuario (HOME para sus credenciales). No pasa DATABASE_URL ni otras claves.
const PASSTHROUGH = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR', 'TERM', 'CLAUDE_CONFIG_DIR'];

export function buildClaudeEnv(
  source: NodeJS.ProcessEnv,
  opts: { apiUrl: string; /** Identidad con la que llaman a la API el plugin y el control de búsquedas. Null: ni uno ni otro. */ agentToken: string | null },
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of Object.keys(source)) {
    if (PASSTHROUGH.includes(key) || key.startsWith('LC_')) {
      const v = source[key];
      if (v !== undefined) env[key] = v;
    }
  }
  env.CHISMOSO_API_URL = opts.apiUrl;
  // `@ruta` en un mensaje (o en la memoria) adjuntaría ficheros del equipo aun
  // sin tools: así llega como texto.
  env.CLAUDE_CODE_DISABLE_ATTACHMENTS = '1';
  // El plugin recibe solo lo que dice su configuración, no el entorno de Claude.
  env.CLAUDE_CODE_MCP_ALLOWLIST_ENV = '1';
  if (source.ANTHROPIC_API_KEY) env.ANTHROPIC_API_KEY = source.ANTHROPIC_API_KEY;
  if (opts.agentToken) {
    env.CHISMOSO_AGENT_TOKEN = opts.agentToken;
    if (source.PLUGIN_CLIENT_KEY) env.PLUGIN_CLIENT_KEY = source.PLUGIN_CLIENT_KEY;
  }
  return env;
}

const SECRET_ENV = ['CHISMOSO_AGENT_TOKEN', 'ANTHROPIC_API_KEY', 'PLUGIN_CLIENT_KEY'];

/**
 * Tapa los secretos del proceso en lo que escribe. Se aplica a toda su salida antes de
 * interpretarla: de ahí salen los eventos, los mensajes guardados, los errores y el registro.
 */
export function hideSecrets(env: Record<string, string>): (text: string) => string {
  const secrets = SECRET_ENV.map((key) => env[key]).filter(Boolean);
  return (text) => secrets.reduce((t, secret) => t.replaceAll(secret, '[oculto]'), text);
}
