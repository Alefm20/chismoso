import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSkillPlugins } from '../assistant/chat-loader.js';
import { TEST_SKILL, testSkillsSource } from '../assistant/scopes/test-skills.js';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FAKE_SEARCH_TOKEN, FAKE_TOKEN, fakeIdentity } from '../assistant/runtime/fake-identity.js';
import { TOOL_CATALOG } from '../assistant/tools/tool-catalog.js';
import { WHO } from '../../core/prisma/fake-tenant-db.js';
import { ClaudeRunner, NO_ACTOR, type ClaudeRunInput } from './claude-runner.js';

function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough({ highWaterMark: 16 }),
    kill: () => true,
  });
  return child;
}

const config = { get: (k: string) => (k === 'AGENT_TIMEOUT_MS' ? '2000' : undefined) };

describe('ClaudeRunner', () => {
  it('drena stderr y lo incluye en el error de salida', async () => {
    const child = fakeChild();
    const runner = new ClaudeRunner(config as never, (() => child) as never, fakeIdentity());
    const p = runner.run({ actor: null, systemPrompt: 'S', prompt: 'P', tooling: { tools: [], web: false, skills: [] } });
    // Mucho más que el buffer del pipe: si nadie lo leyera, se bloquearía.
    for (let i = 0; i < 200; i++) child.stderr.write('x'.repeat(1000));
    child.stderr.write('fallo final\n');
    setImmediate(() => child.emit('close', 1));
    const r = await p;
    expect(r.error).toMatch(/^exit 1: .*fallo final/);
  });

  it('recoge el texto y el uso del stream-json', async () => {
    const child = fakeChild();
    const runner = new ClaudeRunner(config as never, (() => child) as never, fakeIdentity());
    const p = runner.run({ actor: null, systemPrompt: 'S', prompt: 'P', tooling: { tools: [], web: false, skills: [] } });
    child.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hola' }] } }) + '\n');
    child.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', usage: { input_tokens: 5, output_tokens: 3 } }) + '\n');
    setImmediate(() => child.emit('close', 0));
    const r = await p;
    expect(r.text).toContain('hola');
    expect(r.error).toBeUndefined();
  });

  it('modo sin MCP: --system-prompt, sin --mcp-config, maxTurns/modelo propios, URLs y env sin PLUGIN_CLIENT_KEY', async () => {
    const child = fakeChild();
    let argv: string[] = [];
    let env: Record<string, string> = {};
    process.env.PLUGIN_CLIENT_KEY = 'k';
    const runner = new ClaudeRunner(config as never, ((_bin: string, a: string[], o: { env: Record<string, string> }) => ((argv = a), (env = o.env), child)) as never, fakeIdentity());
    const p = runner.run({
      actor: null,
      systemPrompt: 'S',
      prompt: 'P',
      tooling: { tools: [], web: true, skills: [] },
      replaceSystemPrompt: true,
      maxTurns: 7,
      model: 'claude-sonnet-5-5',
    });
    child.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'f', name: 'WebFetch', input: { url: 'https://acme.com' } }] } }) + '\n');
    child.stdout.write(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'f', content: 'ok' }] } }) + '\n');
    setImmediate(() => child.emit('close', 0));
    const r = await p;
    expect(r.fetchedUrls).toEqual(['https://acme.com']);
    expect(r.searchUrls).toEqual([]);
    expect(argv).not.toContain('--mcp-config');
    expect(env.PLUGIN_CLIENT_KEY).toBeUndefined();
    delete process.env.PLUGIN_CLIENT_KEY;
    expect(argv[argv.indexOf('--system-prompt') + 1]).toBe('S');
    expect(argv[argv.indexOf('--max-turns') + 1]).toBe('7');
    expect(argv[argv.indexOf('--model') + 1]).toBe('claude-sonnet-5-5');
  });

  it('skillInstalled: solo si la skill está de verdad en la carpeta configurada', () => {
    const make = (v: string | undefined) =>
      new ClaudeRunner({ get: (k: string) => (k === 'ASSISTANT_PLUGIN_DIR' ? v : undefined) } as never, (() => fakeChild()) as never, fakeIdentity());
    const dir = testSkillsSource();
    const root = buildSkillPlugins(dir, mkdtempSync(join(tmpdir(), 'plugins-')));
    expect(make(root).skillInstalled(TEST_SKILL)).toBe(true);
    expect(make(root).skillInstalled('no-existe')).toBe(false);
    expect(make('/no/existe').skillInstalled(TEST_SKILL)).toBe(false);
    expect(make('').skillInstalled(TEST_SKILL)).toBe(false);
    // Sin configurar se usa la carpeta de la API, que hoy no tiene skills.
    expect(make(undefined).skillInstalled(TEST_SKILL)).toBe(false);
    for (const d of [dir, root]) rmSync(d, { recursive: true, force: true });
  });
});

describe('ClaudeRunner · por quién actúa', () => {
  const actor = { ...WHO, sessionId: 'agent-run:r1', scope: 'agent', runId: 'r1' };
  const pick = (...ids: string[]) => TOOL_CATALOG.filter((t) => ids.includes(t.id));
  const input = (over: Partial<ClaudeRunInput> = {}): ClaudeRunInput => ({ actor, systemPrompt: 'S', prompt: 'P', tooling: { tools: pick('list_users', 'propose_plan'), web: false, skills: [] }, ...over });
  function setup(permissions?: string[]) {
    const child = fakeChild();
    const spawn = vi.fn((_bin: string, _args: string[], _o: { env: Record<string, string> }) => child);
    return { child, spawn, runner: new ClaudeRunner(config as never, spawn as never, fakeIdentity(permissions)) };
  }
  beforeEach(() => void vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  afterEach(() => void vi.restoreAllMocks());

  it('solo recibe las tools que esa persona puede usar, y el token por el entorno', async () => {
    const { child, spawn, runner } = setup(['ia.usar']);
    const p = runner.run(input());
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    child.emit('close', 0);
    await p;
    const [, args, { env }] = spawn.mock.calls[0];
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('mcp__chismoso__propose_plan');
    expect(env.CHISMOSO_AGENT_TOKEN).toBe(FAKE_TOKEN);
    expect(args.join(' ')).not.toContain(FAKE_TOKEN);
  });

  it('con web y sin tools (investigador-web): sin plugin y con el token que solo cuenta búsquedas', async () => {
    const { child, spawn, runner } = setup(['ia.usar']);
    const p = runner.run(input({ tooling: { tools: [], web: true, skills: [] } }));
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    child.emit('close', 0);
    await p;
    const [, args, { env }] = spawn.mock.calls[0];
    expect(args).not.toContain('--mcp-config');
    expect(env.CHISMOSO_AGENT_TOKEN).toBe(FAKE_SEARCH_TOKEN);
    expect(args.join(' ')).not.toContain(FAKE_SEARCH_TOKEN);
  });

  it('si no le queda ninguna y no tiene web, va sin plugin y sin token', async () => {
    const { child, spawn, runner } = setup(['ia.usar']);
    const p = runner.run(input({ tooling: { tools: pick('list_users'), web: false, skills: [] } }));
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    child.emit('close', 0);
    await p;
    expect(spawn.mock.calls[0][1]).not.toContain('--mcp-config');
    expect(spawn.mock.calls[0][2].env).not.toHaveProperty('CHISMOSO_AGENT_TOKEN');
  });

  it('sin persona, o si ya no tiene acceso, Claude no arranca', async () => {
    const { spawn, runner } = setup();
    expect(await runner.run(input({ actor: { ...actor, userId: null } }))).toMatchObject({ text: '', error: NO_ACTOR });
    await expect(runner.run(input({ actor: null }))).rejects.toThrow(/persona/);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('cancelada mientras se prepara: no arranca', async () => {
    const { spawn, runner } = setup();
    const c = new AbortController();
    const p = runner.run(input({ signal: c.signal }));
    c.abort();
    expect((await p).error).toBe('cancelled');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('un secreto que escriba el proceso no llega al texto, a los eventos ni al error', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-secreta');
    try {
      const { child, spawn, runner } = setup();
      const seen: unknown[] = [];
      const p = runner.run(input({ onToolUse: (...a) => void seen.push(a), onToolResult: (r) => void seen.push(r) }));
      await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
      expect(spawn.mock.calls[0][2].env.ANTHROPIC_API_KEY).toBe('sk-ant-secreta');
      const line = (content: unknown[], type = 'assistant') => child.stdout.write(`${JSON.stringify({ type, message: { content } })}\n`);
      line([{ type: 'text', text: `digo ${FAKE_TOKEN}` }, { type: 'tool_use', id: 't', name: 'WebSearch', input: { query: 'sk-ant-secreta' } }]);
      line([{ type: 'tool_result', tool_use_id: 't', content: `da ${FAKE_TOKEN}` }], 'user');
      child.stderr.write(`fallo con sk-ant-secreta y ${FAKE_TOKEN}`);
      setImmediate(() => child.emit('close', 1));
      const r = await p;
      expect(seen).toHaveLength(2);
      expect(r.text).toContain('[oculto]');
      expect(r.error).toContain('[oculto]');
      expect(JSON.stringify([r, seen])).not.toMatch(/sk-ant|token\.de\.prueba/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
