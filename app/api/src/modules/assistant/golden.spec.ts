import { basename, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from './prompts/assistant-prompt.js';
import { toClaudeMessage } from './prompts/slash-command.js';
import { buildClaudeArgs } from './runtime/claude-args.js';
import { SCOPE_KEYS } from './scopes/scope-keys.js';
import { scopeSkills, scopeViews, toolsForScope } from './scopes/scope-registry.js';
import { BACKGROUND_SKILLS, CHAT_SKILLS } from './scopes/scope-skills.js';
import { WEB_SEARCH_HOOK } from './web-search/web-search-gate.js';

// Caracterización del refactor «chat/ skills/ hooks/»: fija la salida actual
// del asistente. Lo que ve Claude (prompt, argv, skills) y lo que ve el
// dashboard (GET /assistant/scopes) no puede cambiar al mover las piezas.

const PLUGIN_ROOT = resolve(process.cwd(), '../claude');

// Las rutas absolutas dependen de la máquina: del plugin se fija el área; del control de búsquedas, el archivo.
function normalizeArgs(args: string[]) {
  return args.map((a, i) => (args[i - 1] === '--plugin-dir' ? `<plugin>/${basename(a)}` : a.replace(WEB_SEARCH_HOOK, `<api>/${basename(WEB_SEARCH_HOOK)}`)));
}

describe('golden: prompt de sistema por ámbito', () => {
  for (const scope of SCOPE_KEYS) {
    for (const skills of [true, false]) {
      it(`${scope} · skills=${skills}`, () => {
        expect(buildSystemPrompt(scope, skills)).toMatchSnapshot();
      });
    }
  }
});

describe('golden: argv de claude -p', () => {
  for (const scope of SCOPE_KEYS) {
    for (const plugin of [true, false]) {
      it(`${scope} · plugin=${plugin}`, () => {
        const args = buildClaudeArgs({
          prompt: 'hola',
          systemPrompt: '<system>',
          scope,
          sessionId: 'session-1',
          model: 'claude-sonnet-5-5',
          mcpServerPath: '/mcp/main.js',
          maxTurns: 12,
          resumeSessionId: 'resume-1',
          pluginDir: plugin ? PLUGIN_ROOT : undefined,
        });
        expect(normalizeArgs(args)).toMatchSnapshot();
      });
    }
  }

  // Worker en segundo plano (claude-runner): tools y skills fijadas por la política.
  it('worker · skills de segundo plano', () => {
    const args = buildClaudeArgs({
      prompt: 'p',
      systemPrompt: '<system>',
      scope: 'agent',
      model: 'claude-sonnet-5-5',
      mcpServerPath: '/mcp/main.js',
      maxTurns: 15,
      pluginDir: PLUGIN_ROOT,
      replaceSystemPrompt: true,
      tooling: { tools: [], web: true, skills: BACKGROUND_SKILLS },
    });
    expect(normalizeArgs(args)).toMatchSnapshot();
  });

  it('worker · tools del chat', () => {
    const args = buildClaudeArgs({
      prompt: 'p',
      systemPrompt: '<system>',
      scope: 'agent',
      model: 'claude-sonnet-5-5',
      mcpServerPath: '/mcp/main.js',
      maxTurns: 15,
      pluginDir: PLUGIN_ROOT,
      tooling: { tools: toolsForScope('agent'), web: true, skills: CHAT_SKILLS },
    });
    expect(normalizeArgs(args)).toMatchSnapshot();
  });
});

describe('golden: «/skill» por ámbito', () => {
  for (const scope of SCOPE_KEYS) {
    it(scope, () => {
      const skills = scopeSkills(scope, true);
      const out: Record<string, string> = {};
      for (const s of [...CHAT_SKILLS, 'no-existe']) {
        try {
          out[s] = toClaudeMessage(`/${s} texto`, skills);
        } catch (err) {
          out[s] = `ERROR: ${(err as Error).message}`;
        }
      }
      expect(out).toMatchSnapshot();
    });
  }
});

describe('golden: GET /assistant/scopes', () => {
  it('con plugin', () => {
    expect(scopeViews(PLUGIN_ROOT)).toMatchSnapshot();
  });
  it('sin plugin', () => {
    expect(scopeViews(undefined)).toMatchSnapshot();
  });
});
