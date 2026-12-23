import { isDeniedHost, READER_DENYLIST } from '../../collection/reader/safe-reader.js';
import { SCOPE_KEYS } from '../scopes/scope-keys.js';
import { scopeDef } from '../scopes/scope-registry.js';
import { WEB_SEARCH_HOOK } from '../web-search/web-search-gate.js';
import { buildClaudeArgs, buildClaudeEnv, hideSecrets } from './claude-args.js';

const at = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
const base = { prompt: 'p', systemPrompt: 'S', scope: 'all' as const, model: 'm', mcpServerPath: '/m.js', maxTurns: 5 };
const source = { PATH: '/bin', HOME: '/h', PLUGIN_CLIENT_KEY: 'clave-plugin', ANTHROPIC_API_KEY: 'sk-ant-secreta', AUTH_SECRET: 'a', AGENT_TOKEN_SECRET: 'b' };

describe('identidad y secretos del proceso de Claude', () => {
  it('el token va en su entorno y llega al plugin por expansión, nunca en argv', () => {
    const env = buildClaudeEnv(source, { apiUrl: 'http://x', agentToken: 'tok.en' });
    expect(env.CHISMOSO_AGENT_TOKEN).toBe('tok.en');
    const args = buildClaudeArgs(base);
    expect(JSON.parse(at(args, '--mcp-config')).mcpServers.chismoso.env.CHISMOSO_AGENT_TOKEN).toBe('${CHISMOSO_AGENT_TOKEN}');
    expect(args.join(' ')).not.toMatch(/tok\.en|sk-ant|clave-plugin/);
  });

  it('sin token no hay plugin: ni su clave', () => {
    const env = buildClaudeEnv(source, { apiUrl: 'http://x', agentToken: null });
    expect(env).not.toHaveProperty('CHISMOSO_AGENT_TOKEN');
    expect(env).not.toHaveProperty('PLUGIN_CLIENT_KEY');
  });

  it('ANTHROPIC_API_KEY llega a Claude si está; vacía o ausente, no se define', () => {
    expect(buildClaudeEnv(source, { apiUrl: 'http://x', agentToken: null }).ANTHROPIC_API_KEY).toBe('sk-ant-secreta');
    for (const ANTHROPIC_API_KEY of ['', undefined]) {
      expect(buildClaudeEnv({ ...source, ANTHROPIC_API_KEY }, { apiUrl: 'http://x', agentToken: null })).not.toHaveProperty('ANTHROPIC_API_KEY');
    }
  });

  it('el plugin no hereda el entorno de Claude ni recibe ANTHROPIC_API_KEY', () => {
    expect(buildClaudeEnv(source, { apiUrl: 'http://x', agentToken: 't' }).CLAUDE_CODE_MCP_ALLOWLIST_ENV).toBe('1');
    // Por si una versión de Claude no conoce esa variable: se pisa con vacío.
    expect(JSON.parse(at(buildClaudeArgs(base), '--mcp-config')).mcpServers.chismoso.env.ANTHROPIC_API_KEY).toBe('');
  });

  it('las claves con las que se firma no salen de la API', () => {
    const env = buildClaudeEnv(source, { apiUrl: 'http://x', agentToken: 't' });
    expect(env).not.toHaveProperty('AUTH_SECRET');
    expect(env).not.toHaveProperty('AGENT_TOKEN_SECRET');
  });

  it('hideSecrets tapa el token y las claves en lo que escribe el proceso', () => {
    const hide = hideSecrets(buildClaudeEnv(source, { apiUrl: 'http://x', agentToken: 'tok.en' }));
    expect(hide('a tok.en b sk-ant-secreta c clave-plugin tok.en')).toBe('a [oculto] b [oculto] c [oculto] [oculto]');
    expect(hide('PATH=/bin http://x')).toBe('PATH=/bin http://x');
    expect(hideSecrets({})('igual')).toBe('igual');
  });
});

// Cómo casa Claude Code `WebFetch(domain:…)` según su documentación: `*.` delante
// cubre cualquier profundidad; en otro sitio, `*` es una sola etiqueta.
function matches(rule: string, host: string) {
  const pattern = /^WebFetch\(domain:(.+)\)$/.exec(rule)![1];
  const deep = pattern.startsWith('*.');
  const body = (deep ? pattern.slice(2) : pattern).split('.').map((l) => (l === '*' ? '[^.]+' : l.replace(/[^a-z0-9-]/g, '\\$&'))).join('\\.');
  return new RegExp(`^${deep ? '(?:[^.]+\\.)+' : ''}${body}$`, 'i').test(host);
}

describe('sitios vetados para WebFetch', () => {
  const deny = JSON.parse(at(buildClaudeArgs(base), '--settings')).permissions.deny as string[];

  it('cada sitio de la lista queda denegado por dominio, con sus subdominios y países', () => {
    const { suffixes, labels } = READER_DENYLIST;
    const hosts = [
      ...suffixes.flatMap((s) => [s, `www.${s}`, `a.b.${s}`]),
      ...labels.flatMap((l) => [`${l}.com`, `www.${l}.es`, `${l}.com.do`, `maps.${l}.co.uk`, `a.b.${l}.com`]),
    ];
    for (const host of hosts) {
      expect(isDeniedHost(host), host).toBe(true);
      expect(deny.some((r) => matches(r, host)), host).toBe(true);
    }
  });

  it('Revolico no se abre: la persona no lo quiere leer por Internet hasta tener permiso', () => {
    for (const host of ['revolico.com', 'www.revolico.com']) {
      expect(isDeniedHost(host), host).toBe(true);
      expect(deny.some((r) => matches(r, host)), host).toBe(true);
    }
  });

  it('no deniega otros sitios', () => {
    for (const host of ['norevolico.com', 'tiodomin.com', 'notlinkedin.com', 'x.com.example.org', 'mygoogle.com', 'netflix.com']) {
      expect(deny.filter((r) => matches(r, host)), host).toEqual([]);
    }
  });

  it('también en los planes y el agente autónomo; sin web no hace falta', () => {
    const settings = (web: boolean) => JSON.parse(at(buildClaudeArgs({ ...base, scope: 'agent', tooling: { tools: [], web, skills: [] } }), '--settings'));
    expect(settings(true).permissions.deny).toEqual(deny);
    expect(settings(false)).not.toHaveProperty('permissions');
  });
});

describe('control de las búsquedas en Internet', () => {
  const settings = (args: string[]) => JSON.parse(at(args, '--settings'));
  const background = (web: boolean) => buildClaudeArgs({ ...base, scope: 'agent', tooling: { tools: [], web, skills: [] } });

  it('va antes de cada búsqueda, y si el control falla, bloquea', () => {
    const { hooks } = settings(buildClaudeArgs(base));
    expect(hooks).toEqual({
      PreToolUse: [{ matcher: 'WebSearch', hooks: [{ type: 'command', command: process.execPath, args: [WEB_SEARCH_HOOK], timeout: 30, onFailure: 'block' }] }],
    });
    expect(settings(background(true)).hooks).toEqual(hooks);
  });

  it('ninguna ejecución con WebSearch va sin control; sin web no se pone', () => {
    for (const scope of SCOPE_KEYS) {
      const args = buildClaudeArgs({ ...base, scope });
      expect(at(args, '--tools').includes('WebSearch'), scope).toBe(Boolean(scopeDef(scope).web));
      expect('hooks' in settings(args), scope).toBe(Boolean(scopeDef(scope).web));
    }
    expect(settings(background(false))).not.toHaveProperty('hooks');
  });

  it('no lleva secretos en argv ni en los ajustes', () => {
    vi.stubEnv('PLUGIN_CLIENT_KEY', 'clave-plugin');
    vi.stubEnv('CHISMOSO_AGENT_TOKEN', 'tok.en');
    try {
      expect(buildClaudeArgs(base).join(' ')).not.toMatch(/tok\.en|clave-plugin/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('un buscador abierto con WebFetch no sirve para saltarse la cuenta', () => {
    const deny = settings(buildClaudeArgs(base)).permissions.deny as string[];
    for (const host of ['www.google.com', 'www.bing.com', 'duckduckgo.com', 'html.duckduckgo.com', 'search.brave.com', 'search.yahoo.com', 'yandex.com']) {
      expect(deny.some((r) => matches(r, host)), host).toBe(true);
    }
  });
});
