import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSkillPlugins } from '../assistant/chat-loader.js';
import { TEST_SKILL, testSkillsSource } from '../assistant/scopes/test-skills.js';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { ClaudeRunner } from './claude-runner.js';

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
    const runner = new ClaudeRunner(config as never, (() => child) as never);
    const p = runner.run({ systemPrompt: 'S', prompt: 'P', tooling: { tools: [], web: false, skills: [] } });
    // Mucho más que el buffer del pipe: si nadie lo leyera, se bloquearía.
    for (let i = 0; i < 200; i++) child.stderr.write('x'.repeat(1000));
    child.stderr.write('fallo final\n');
    setImmediate(() => child.emit('close', 1));
    const r = await p;
    expect(r.error).toMatch(/^exit 1: .*fallo final/);
  });

  it('recoge el texto y el uso del stream-json', async () => {
    const child = fakeChild();
    const runner = new ClaudeRunner(config as never, (() => child) as never);
    const p = runner.run({ systemPrompt: 'S', prompt: 'P', tooling: { tools: [], web: false, skills: [] } });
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
    const runner = new ClaudeRunner(config as never, ((_bin: string, a: string[], o: { env: Record<string, string> }) => ((argv = a), (env = o.env), child)) as never);
    const p = runner.run({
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
      new ClaudeRunner({ get: (k: string) => (k === 'ASSISTANT_PLUGIN_DIR' ? v : undefined) } as never, (() => fakeChild()) as never);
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
