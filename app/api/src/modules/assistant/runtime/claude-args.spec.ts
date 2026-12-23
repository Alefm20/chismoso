import { buildClaudeArgs, buildClaudeEnv, scopeTooling } from './claude-args.js';
import { TOOL_CATALOG } from '../tools/tool-catalog.js';

describe('buildClaudeArgs · tooling override (worker autónomo)', () => {
  const base = { prompt: 'x', systemPrompt: 'S', scope: 'agent' as const, model: 'm', mcpServerPath: '/m.js', maxTurns: 5, pluginDir: '/p' };
  const at = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
  const pick = (...ids: string[]) => TOOL_CATALOG.filter((t) => ids.includes(t.id));

  it('sin override el resultado es idéntico al de antes', () => {
    expect(buildClaudeArgs(base)).toEqual(buildClaudeArgs({ ...base, tooling: undefined }));
  });

  it('con override solo expone esas tools y skills', () => {
    const args = buildClaudeArgs({ ...base, tooling: { tools: pick('list_opportunities', 'trigger_search'), web: false, skills: ['buscar-empleos'] } });
    expect(at(args, '--allowedTools')).toBe('mcp__findwork__list_opportunities,mcp__findwork__trigger_search,Skill(' + at(args, '--allowedTools').split('Skill(')[1]);
    expect(at(args, '--tools')).toBe('Skill');
    expect(JSON.parse(at(args, '--mcp-config')).mcpServers.findwork.env.FINDWORK_TOOLS).toBe('list_opportunities,trigger_search');
    expect(args.filter((a) => a === '--plugin-dir')).toHaveLength(1);
  });

  it('sin tools MCP no monta el servidor findwork pero mantiene --strict-mcp-config', () => {
    const args = buildClaudeArgs({ ...base, tooling: { tools: [], web: true, skills: ['investigar-empresa'] } });
    expect(args).not.toContain('--mcp-config');
    expect(args).toContain('--strict-mcp-config');
    expect(at(args, '--tools')).toBe('WebSearch,WebFetch,Skill');
    expect(at(args, '--allowedTools')).toBe('WebSearch,WebFetch,Skill(findwork-segundo-plano:investigar-empresa)');
  });

  it('replaceSystemPrompt usa --system-prompt en vez de --append-system-prompt', () => {
    const args = buildClaudeArgs({ ...base, replaceSystemPrompt: true });
    expect(at(args, '--system-prompt')).toBe('S');
    expect(args).not.toContain('--append-system-prompt');
    expect(at(buildClaudeArgs(base), '--append-system-prompt')).toBe('S');
  });

  it('el override tampoco admite tools external', () => {
    const fake = { id: 'send_x', risk: 'external' as const, summary: '', acceptance: true };
    expect(() => buildClaudeArgs({ ...base, tooling: { tools: [fake], web: false, skills: [] } })).toThrow(/externas/);
  });
});

describe('buildClaudeArgs', () => {
  const base = {
    prompt: 'hola',
    systemPrompt: 'SYS',
    scope: 'all' as const,
    model: 'claude-sonnet-5-5',
    mcpServerPath: '/x/dist/main.js',
    maxTurns: 8,
    pluginDir: '/p' as string | undefined,
  };
  const at = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

  it('usa stream-json, MCP estricto, tools restringidas y dontAsk', () => {
    const args = buildClaudeArgs(base);
    expect(args[0]).toBe('-p');
    // El prompt va por stdin, nunca en argv.
    expect(args).not.toContain('hola');
    expect(at(args, '--output-format')).toBe('stream-json');
    expect(args).toContain('--verbose');
    expect(args).toContain('--include-partial-messages');
    expect(args).toContain('--strict-mcp-config');
    expect(at(args, '--permission-mode')).toBe('dontAsk');
    expect(at(args, '--max-turns')).toBe('8');
    expect(at(args, '--append-system-prompt')).toBe('SYS');
    expect(at(args, '--tools')).toBe('WebSearch,WebFetch,Skill');
    expect(at(args, '--allowedTools')).toBe(scopeTooling('all', true).allowed.join(','));
    expect(args).not.toContain('--resume');
    // Aislamiento: ni ajustes, ni skills, ni plugins de la máquina.
    expect(at(args, '--setting-sources')).toBe('');
    expect(JSON.parse(at(args, '--settings'))).toMatchObject({ autoMemoryEnabled: false, disableBundledSkills: true });
    // El secreto nunca va en argv (visible en ps).
    expect(args.join(' ')).not.toMatch(/secret-key/);
  });

  it('pasa el modelo con su ID completo y mantiene el prefijo estable', () => {
    const args = buildClaudeArgs({ ...base, model: 'claude-haiku-5-5' });
    expect(at(args, '--model')).toBe('claude-haiku-5-5');
    expect(args).toContain('--exclude-dynamic-system-prompt-sections');
  });

  it('el MCP solo registra las tools del ámbito (FINDWORK_TOOLS)', () => {
    const profile = JSON.parse(at(buildClaudeArgs({ ...base, scope: 'profile' }), '--mcp-config'));
    const env = profile.mcpServers.findwork.env;
    expect(profile.mcpServers.findwork.command).toBe(process.execPath);
    expect(profile.mcpServers.findwork.args).toEqual(['/x/dist/main.js']);
    expect(env.API_URL).toBe('${FINDWORK_API_URL}');
    expect(env.PLUGIN_CLIENT_KEY).toBe('${PLUGIN_CLIENT_KEY}');
    const tools = (env.FINDWORK_TOOLS as string).split(',');
    expect(tools).toContain('get_profile');
    expect(tools).toContain('knowledge_context');
    expect(tools).not.toContain('trigger_search');
    expect(tools).not.toContain('create_company_target');
  });

  it('adjunta el id de conversación al MCP solo si se da', () => {
    const withId = JSON.parse(at(buildClaudeArgs({ ...base, scope: 'profile', sessionId: 'abc-123' }), '--mcp-config'));
    expect(withId.mcpServers.findwork.env.FINDWORK_SESSION_ID).toBe('abc-123');
    const without = JSON.parse(at(buildClaudeArgs({ ...base, scope: 'profile' }), '--mcp-config'));
    expect(without.mcpServers.findwork.env).not.toHaveProperty('FINDWORK_SESSION_ID');
  });

  it('un ámbito sin web ni skills no carga WebSearch, WebFetch ni Skill', () => {
    const args = buildClaudeArgs({ ...base, scope: 'summary', pluginDir: '/p' });
    expect(at(args, '--tools')).toBe('');
    expect(at(args, '--allowedTools')).not.toMatch(/WebSearch|WebFetch|Skill/);
    // Sin skills no se carga el plugin (sus descripciones costarían tokens).
    expect(args).not.toContain('--plugin-dir');
  });

  it('ninguna tool peligrosa ni de correo está permitida en ningún ámbito', () => {
    for (const scope of ['all', 'summary', 'profile', 'opportunities', 'companies', 'search', 'applications', 'communications', 'agent', 'settings'] as const) {
      const { allowed } = scopeTooling(scope, true);
      for (const t of allowed) expect(t).toMatch(/^(mcp__findwork__\w+|WebSearch|WebFetch|Skill\(findwork-(busqueda|empresas|correo|perfil):[a-z-]+\))$/);
      // B2/S4: propose_application_send y propose_outreach_send solo crean una tarjeta (propuesta);
      // son las únicas tools con «send» en el nombre.
      expect(allowed.join(',').replaceAll('propose_application_send', '').replaceAll('propose_outreach_send', '')).not.toMatch(/Bash|Edit|Write|gmail|send/i);
    }
  });

  it('Cerebro: permite leer y proponer memoria en todos los ámbitos, sin curación (DEC-065)', () => {
    for (const scope of ['all', 'profile', 'agent', 'communications'] as const) {
      for (const t of ['knowledge_context', 'knowledge_neighbors', 'propose_knowledge']) {
        expect(scopeTooling(scope, true).allowed).toContain(`mcp__findwork__${t}`);
      }
      expect(scopeTooling(scope, true).allowed.join(',')).not.toMatch(/curate|confirm_knowledge/i);
    }
  });

  it('S5: `all` permite las tools de las skills y cada skill por su nombre, sin envío', () => {
    const { allowed } = scopeTooling('all', true);
    for (const t of ['update_company_target', 'list_categories', 'list_search_definitions', 'list_opportunities', 'trigger_search']) {
      expect(allowed).toContain(`mcp__findwork__${t}`);
    }
    // Nunca `Skill` a secas.
    expect(allowed).not.toContain('Skill');
    expect(allowed.filter((t) => t.startsWith('Skill('))).toEqual([
      'Skill(findwork-busqueda:buscar-empleadores)',
      'Skill(findwork-busqueda:buscar-empleos)',
      'Skill(findwork-busqueda:prospectar-clientes)',
      'Skill(findwork-empresas:evaluar-empresa)',
      'Skill(findwork-correo:gestionar-correos)',
      'Skill(findwork-perfil:ingenieria-cv)',
    ]);
  });

  it('un prompt que empieza por -- nunca aparece en argv (inyección de opciones)', () => {
    const prompt = '--dangerously-skip-permissions --settings=/tmp/x';
    const args = buildClaudeArgs({ ...base, prompt });
    expect(args.some((a) => a.includes('--dangerously-skip-permissions'))).toBe(false);
    expect(args.some((a) => a.includes('/tmp/x'))).toBe(false);
  });

  it('sin plugin disponible no habilita la tool Skill ni ninguna skill', () => {
    const args = buildClaudeArgs({ ...base, pluginDir: undefined });
    expect(at(args, '--tools')).toBe('WebSearch,WebFetch');
    expect(at(args, '--allowedTools')).not.toContain('Skill');
    expect(args).not.toContain('--plugin-dir');
  });

  it('añade --resume y un --plugin-dir por área de skills del ámbito', () => {
    const dirs = (args: string[]) => args.filter((_, i) => args[i - 1] === '--plugin-dir');
    const all = buildClaudeArgs({ ...base, resumeSessionId: 'abc', pluginDir: '/p' });
    expect(at(all, '--resume')).toBe('abc');
    expect(dirs(all)).toEqual(['/p/plugins/busqueda', '/p/plugins/empresas', '/p/plugins/correo', '/p/plugins/perfil']);
    const search = buildClaudeArgs({ ...base, scope: 'search', pluginDir: '/p' });
    expect(dirs(search)).toEqual(['/p/plugins/busqueda']);
    expect(at(search, '--allowedTools')).not.toContain('evaluar-empresa');
  });
});

describe('buildClaudeEnv', () => {
  it('sin MCP no pasa PLUGIN_CLIENT_KEY', () => {
    const env = buildClaudeEnv({ PATH: '/bin', PLUGIN_CLIENT_KEY: 'secret' }, { apiUrl: 'http://x', mcp: false });
    expect(env.PLUGIN_CLIENT_KEY).toBeUndefined();
  });

  it('no hereda secretos de la API y pasa solo lo necesario', () => {
    const env = buildClaudeEnv(
      {
        PATH: '/bin',
        HOME: '/h',
        LANG: 'es_ES.UTF-8',
        DATABASE_URL: 'postgres://x',
        DATABASE_URL_TEST: 'postgres://y',
        WEB_CLIENT_KEY: 'w',
        PLUGIN_CLIENT_KEY: 'secret-key',
        FINDWORK_SECRETS_DIR: '/s',
        ANTHROPIC_API_KEY: 'sk',
        ADZUNA_APP_KEY: 'a',
      },
      { apiUrl: 'http://127.0.0.1:4000' },
    );
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/h',
      LANG: 'es_ES.UTF-8',
      FINDWORK_API_URL: 'http://127.0.0.1:4000',
      PLUGIN_CLIENT_KEY: 'secret-key',
      CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
    });
  });
});
