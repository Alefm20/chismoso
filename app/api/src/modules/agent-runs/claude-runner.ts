import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildClaudeArgs, buildClaudeEnv, type ToolingOverride } from '../assistant/runtime/claude-args.js';
import { CLAUDE_SPAWNER, type ClaudeSpawner } from '../assistant/runtime/claude-spawner.js';
import { ClaudeStreamParser, type AssistantUsage } from '../assistant/runtime/claude-stream.parser.js';
import { resolveModel } from '../assistant/models/model-catalog.js';
import { BACKGROUND_SKILLS, CHAT_SKILLS, hasSkills, type SkillName } from '../assistant/scopes/scope-skills.js';
import { resolveSkillPluginRoot } from '../assistant/chat-loader.js';

export interface ClaudeRunResult {
  text: string;
  usage?: AssistantUsage;
  error?: string;
  /** Páginas leídas con WebFetch (con éxito y sin redirección). */
  fetchedUrls: string[];
  /** URLs devueltas por WebSearch (estructuradas), no leídas. */
  searchUrls: string[];
}

export interface ClaudeRunInput {
  systemPrompt: string;
  prompt: string;
  tooling: ToolingOverride;
  /** --system-prompt (reemplazo) en vez de --append-system-prompt. */
  replaceSystemPrompt?: boolean;
  /** Sustituyen AGENT_MAX_TURNS / AGENT_MODEL para esta ejecución. */
  maxTurns?: number;
  model?: string;
  /** Aborta el proceso (cancelación del plan): resuelve con error 'cancelled'. */
  signal?: AbortSignal;
  /** Cada tool_use del stream (nombre sin prefijo MCP). Si devuelve un texto, se mata el proceso y ese texto es el error. */
  onToolUse?: (name: string, use?: { id: string; summary: string }) => string | void;
  /** Cada tool_result del stream: cierra la acción abierta con ese id. */
  onToolResult?: (result: { id: string; name: string; isError: boolean; summary: string }) => void;
}

// DEC-088: Claude headless desde el worker, con el mismo aislamiento que el
// chat (claude-args) y las tools que decide la política en cada ejecución.
@Injectable()
export class ClaudeRunner {
  constructor(
    private readonly config: ConfigService,
    @Inject(CLAUDE_SPAWNER) private readonly spawner: ClaudeSpawner,
  ) {}

  get enabled() {
    return this.config.get<string>('AGENT_AUTONOMY_ENABLED') !== 'false';
  }

  // Mismo origen que el chat (chat-loader): sin ASSISTANT_PLUGIN_DIR, las
  // skills de la API; vacía = sin skills; otra ruta = esa.
  private pluginRoot() {
    return resolveSkillPluginRoot(this.config.get<string>('ASSISTANT_PLUGIN_DIR'));
  }

  /** La skill (y su plugin) está disponible para el worker. */
  skillInstalled(name: SkillName) {
    const root = this.pluginRoot();
    return Boolean(root && hasSkills(root, [name]));
  }

  async run(input: ClaudeRunInput): Promise<ClaudeRunResult> {
    const num = (key: string, def: number) => {
      const n = Number(this.config.get<string>(key));
      return Number.isFinite(n) && n > 0 ? n : def;
    };
    const pluginDirRaw = this.pluginRoot();
    // Con skills de segundo plano se exigen esas; si no, las del chat (agent-runs).
    const needed = input.tooling.skills.some((s) => BACKGROUND_SKILLS.includes(s)) ? input.tooling.skills : CHAT_SKILLS;
    const pluginDir = pluginDirRaw && hasSkills(pluginDirRaw, needed) ? pluginDirRaw : undefined;
    const cwd = join(tmpdir(), 'findwork-agent');
    mkdirSync(cwd, { recursive: true });
    const args = buildClaudeArgs({
      prompt: input.prompt,
      systemPrompt: input.systemPrompt,
      scope: 'agent',
      model: resolveModel(input.model ?? this.config.get<string>('AGENT_MODEL'), this.config.get<string>('ASSISTANT_DEFAULT_MODEL')),
      mcpServerPath: resolve(process.cwd(), this.config.get<string>('ASSISTANT_MCP_SERVER') || '../findwork-claude/dist/main.js'),
      maxTurns: Math.min(input.maxTurns ?? num('AGENT_MAX_TURNS', 15), 50),
      pluginDir,
      tooling: input.tooling,
      replaceSystemPrompt: input.replaceSystemPrompt,
    });
    const apiUrl = `http://${this.config.get<string>('HOST') ?? '127.0.0.1'}:${this.config.get<string>('PORT') ?? '4000'}`;
    const env = buildClaudeEnv(process.env, { apiUrl, mcp: input.tooling.tools.length > 0 });
    const timeoutMs = num('AGENT_TIMEOUT_MS', 600_000);
    const child = this.spawner(this.config.get<string>('CLAUDE_BIN') || 'claude', args, { env, cwd, input: input.prompt });

    return new Promise<ClaudeRunResult>((done) => {
      const parser = new ClaudeStreamParser();
      let buffer = '';
      let usage: AssistantUsage | undefined;
      let error: string | undefined;
      let settled = false;
      const urls = () => ({ fetchedUrls: parser.fetchedUrls, searchUrls: parser.searchUrls });
      // stderr se drena siempre: con el pipe lleno Claude se bloquearía.
      let stderr = '';
      child.stderr.on('data', (d: Buffer) => {
        stderr = (stderr + d.toString('utf8')).slice(-2000);
      });
      const finish = (r: ClaudeRunResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', onAbort);
        done(r);
      };
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish({ text: parser.text, usage, error: 'timeout', ...urls() });
      }, timeoutMs);
      const onAbort = () => {
        child.kill('SIGKILL');
        finish({ text: parser.text, usage, error: 'cancelled', ...urls() });
      };
      if (input.signal?.aborted) onAbort();
      else input.signal?.addEventListener('abort', onAbort, { once: true });
      const consume = (line: string) => {
        for (const ev of parser.push(line)) {
          if (ev.type === 'done') usage = ev.usage;
          if (ev.type === 'error') error = ev.message;
          if (ev.type === 'tool_result' && !settled) input.onToolResult?.({ id: ev.id, name: ev.name, isError: ev.isError, summary: ev.summary });
          if (ev.type === 'tool_use' && !settled) {
            const reason = input.onToolUse?.(ev.name, { id: ev.id, summary: ev.summary });
            if (reason) {
              child.kill('SIGKILL');
              finish({ text: parser.text, usage, error: reason, ...urls() });
            }
          }
        }
      };
      child.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          consume(buffer.slice(0, nl));
          buffer = buffer.slice(nl + 1);
        }
      });
      child.on('error', (err) => finish({ text: parser.text, usage, error: err.message, ...urls() }));
      child.on('close', (code) => {
        if (buffer) consume(buffer);
        const exit = code && code !== 0 ? `exit ${code}${stderr ? `: ${stderr.trim().slice(-500)}` : ''}` : undefined;
        finish({ text: parser.text, usage, error: error ?? exit, ...urls() });
      });
    });
  }
}
