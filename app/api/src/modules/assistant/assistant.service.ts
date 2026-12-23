import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { AuditService } from '../../core/audit/audit.service.js';
import { ContextBuilder } from '../knowledge/context-builder.js';
import { moveTo, type Screen } from '../knowledge/screen.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { requirePerson, type Viewer } from '../../core/context/identity.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { UNTITLED_SESSION, buildSystemPrompt, titleFromMessage, withMemory } from './prompts/assistant-prompt.js';
import { hasSkills } from './scopes/scope-skills.js';
import { resolveSkillPluginRoot } from './chat-loader.js';
import { toClaudeMessage } from './prompts/slash-command.js';
import { MODEL_CATALOG, resolveModel } from './models/model-catalog.js';
import { attachmentInput } from './attachments/attachment-input.js';
import { AttachmentsService } from './attachments/attachments.service.js';
import { ProposalsService } from './proposals/proposals.service.js';
import type { ScopeKey } from './scopes/scope-keys.js';
import { scopeDef, scopeSkills, scopeViews, sessionScope, toolsFor, type SessionScope } from './scopes/scope-registry.js';
import { buildSuggestions, hasDynamicSuggestions, type AssistantSuggestion } from './scopes/suggestions.js';
import { SummaryService } from '../summary/summary.service.js';
import type { CreateAssistantSessionInput } from './assistant.schemas.js';
import { AgentIdentity } from './runtime/agent-identity.js';
import { buildClaudeArgs, buildClaudeEnv, hideSecrets } from './runtime/claude-args.js';
import { limitsForScope } from './runtime/scope-limits.js';
import { CLAUDE_SPAWNER, type ClaudeChild, type ClaudeSpawner } from './runtime/claude-spawner.js';
import {
  ClaudeStreamParser,
  type AssistantBlock,
  type AssistantEvent,
  type AssistantKnowledgeCard,
  type AssistantUsage,
} from './runtime/claude-stream.parser.js';

export type AssistantStreamEvent = AssistantEvent | { type: 'error'; message: string; code: string };

/** `access_lost`: se cerró la sesión de la persona o cambiaron sus permisos. */
type StopReason = 'cancelled' | 'timeout' | 'access_lost';

interface RunningRun {
  sessionId: string;
  // De quién es la conversación: solo esa persona la ve en curso y la detiene.
  viewer: Viewer;
  // Modelo con el que corre este turno (se guarda con la respuesta).
  model?: string;
  child?: ClaudeChild;
  // Tapa los secretos del proceso en lo que escribe.
  hide: (text: string) => string;
  stop: (reason: StopReason) => void;
  // Fuerza el fin del bombeo aunque el proceso no emita close (salvaguarda).
  abandon?: () => void;
  timers: NodeJS.Timeout[];
}

export interface AssistantRun {
  done: Promise<void>;
  cancel: (reason?: 'cancelled' | 'access_lost') => void;
}

const STDERR_TAIL = 500;
// Se guarda más de lo que se enseña: un secreto cortado por la mitad no se taparía.
const STDERR_BUFFER = 20_000;

// Directorio de trabajo de cada `claude -p` (aislado del repo).
const assistantCwd = () => join(tmpdir(), 'chismoso-assistant');
// Los ids de sesión de Claude son UUID: nada de rutas arbitrarias al borrar.
const CLAUDE_SESSION_ID = /^[A-Za-z0-9-]{1,100}$/;

// Bloques que representan una propuesta (su estado se repinta al reabrir).
const PROPOSAL_BLOCKS = new Set(['proposal']);

@Injectable()
export class AssistantService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AssistantService.name);
  // RISK-016/RISK-014: un único subproceso de Claude a la vez.
  private running: RunningRun | null = null;
  // Última ruta de plugin avisada, para no repetir el aviso en cada petición.
  private warnedPluginDir?: string;

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly contextBuilder: ContextBuilder,
    private readonly proposals: ProposalsService,
    private readonly attachments: AttachmentsService,
    @Inject(CLAUDE_SPAWNER) private readonly spawner: ClaudeSpawner,
    private readonly summary: SummaryService,
    private readonly identity: AgentIdentity,
  ) {}

  // Un reinicio de la API pierde los subprocesos: nada puede seguir RUNNING.
  async onModuleInit() {
    for (const tenantId of await this.db.activeTenantIds()) {
      await this.db.run(tenantId, (tx) => tx.assistantSession.updateMany({ where: { status: 'RUNNING' }, data: { status: 'IDLE' } }));
    }
  }

  // Apagado de la API (enableShutdownHooks en main.ts): no dejar Claude ni su
  // servidor MCP huérfanos.
  onModuleDestroy() {
    const run = this.running;
    if (!run) return;
    run.stop('cancelled');
    run.child?.kill('SIGKILL');
  }

  // Única fuente de si hay skills: sin directorio utilizable, ni prompt, ni
  // tools, ni plugin, ni «/skill», ni /assistant/scopes las ofrecen. Sin
  // definir ASSISTANT_PLUGIN_DIR = las skills de la API (src/assistant/skills);
  // vacía = desactivadas; otra ruta = esa.
  private pluginDir(): string | undefined {
    const dir = resolveSkillPluginRoot(this.config.get<string>('ASSISTANT_PLUGIN_DIR'));
    if (!dir) return undefined;
    if (hasSkills(dir)) return dir;
    if (this.warnedPluginDir !== dir) {
      this.warnedPluginDir = dir;
      this.logger.warn(`el asistente va sin skills: ${dir} no existe o no las tiene (ASSISTANT_PLUGIN_DIR)`);
    }
    return undefined;
  }

  private get settings() {
    const num = (key: string, def: number) => {
      const n = Number(this.config.get<string>(key));
      return Number.isFinite(n) && n > 0 ? n : def;
    };
    return {
      enabled: this.config.get<string>('ASSISTANT_ENABLED') !== 'false',
      // Modelo por defecto (ID del catálogo); si no es válido, Sonnet 5.5.
      defaultModel: this.config.get<string>('ASSISTANT_DEFAULT_MODEL'),
      claudeBin: this.config.get<string>('CLAUDE_BIN') || 'claude',
      // Turnos y tiempo por ámbito: ver limitsForScope.
      limitsFor: (scope: SessionScope) =>
        limitsForScope(scope, {
          ASSISTANT_MAX_TURNS: this.config.get<string>('ASSISTANT_MAX_TURNS'),
          ASSISTANT_TIMEOUT_MS: this.config.get<string>('ASSISTANT_TIMEOUT_MS'),
          ASSISTANT_MAX_TURNS_RESEARCH: this.config.get<string>('ASSISTANT_MAX_TURNS_RESEARCH'),
          ASSISTANT_TIMEOUT_RESEARCH_MS: this.config.get<string>('ASSISTANT_TIMEOUT_RESEARCH_MS'),
        }),
      // Tras SIGTERM, espera antes de SIGKILL; tras SIGKILL, la misma espera
      // antes de abandonar el proceso y liberar el lock.
      killGraceMs: num('ASSISTANT_KILL_GRACE_MS', 5_000),
      // Rutas relativas (.env) se resuelven contra la raíz de la API: el
      // subproceso corre en un cwd temporal.
      mcpServerPath: resolve(
        process.cwd(),
        this.config.get<string>('ASSISTANT_MCP_SERVER') || '../claude/dist/main.js',
      ),
      pluginDir: this.pluginDir(),
      apiUrl: `http://${this.config.get<string>('HOST') ?? '127.0.0.1'}:${this.config.get<string>('PORT') ?? '4000'}`,
    };
  }

  // Solo el dashboard abre el asistente: el plugin (que ya es Claude) no
  // puede lanzar más subprocesos de Claude (RISK-014).
  assertWeb(client: ClientName | undefined) {
    if (client !== 'web') throw new ForbiddenException('el asistente solo se usa desde el dashboard');
  }

  status(viewer: Viewer) {
    return { enabled: this.settings.enabled, running: this.running && isOwn(this.running, viewer) ? this.running.sessionId : null };
  }

  // Ámbitos (prompt + tools + sugerencias por página) y modelos elegibles.
  // El dashboard los consulta para no duplicar la tabla de páginas. Las tools son
  // las que tendría esta persona, no todas las de la pantalla.
  async scopes(viewer: Viewer) {
    const person = await this.identity.of(viewer);
    return {
      scopes: scopeViews(this.settings.pluginDir, (scope) => (person ? toolsFor(scope, person.access.permissions, person.policies) : [])),
      models: MODEL_CATALOG,
      defaultModel: resolveModel(null, this.settings.defaultModel),
    };
  }

  // Señales del Resumen (últimos 7 días) solo en los ámbitos con reglas. Si
  // el Resumen falla, se devuelven las fijas: el chat nunca queda sin tarjetas.
  async suggestions(viewer: Viewer, scope: ScopeKey): Promise<{ scope: ScopeKey; suggestions: AssistantSuggestion[] }> {
    const fallback = scopeDef(scope).suggestions;
    let signals = null;
    if (hasDynamicSuggestions(scope)) {
      try {
        signals = await this.summary.get(viewer, 7);
      } catch (err) {
        this.logger.warn(`Sugerencias sin señales del Resumen: ${(err as Error).message}`);
      }
    }
    return { scope, suggestions: buildSuggestions(scope, signals, fallback) };
  }

  async createSession(viewer: Viewer, input: CreateAssistantSessionInput) {
    return this.db.run(viewer.tenantId, async (tx) => {
      const session = await tx.assistantSession.create({
        data: {
          userId: requirePerson(viewer),
          scope: input.scope,
          model: input.model ?? null,
          title: input.title ?? UNTITLED_SESSION,
          // El chat empieza en blanco; la columna es obligatoria.
          context: {},
        },
      });
      // Sin el título: la auditoría la ve más gente que la conversación.
      await this.record(tx, viewer, session.id, 'assistant.session.created', { after: { scope: session.scope, model: session.model } });
      return session;
    });
  }

  listSessions(viewer: Viewer) {
    return this.db.run(viewer.tenantId, (tx) =>
      tx.assistantSession.findMany({
        where: { userId: requirePerson(viewer) },
        orderBy: { updatedAt: 'desc' },
        take: 50,
        select: { id: true, title: true, status: true, createdAt: true, updatedAt: true },
      }),
    );
  }

  async getSession(viewer: Viewer, id: string) {
    const session = await this.db.run(viewer.tenantId, (tx) =>
      tx.assistantSession.findFirst({
        where: { id, userId: requirePerson(viewer) },
        include: { messages: { orderBy: { createdAt: 'asc' } } },
      }),
    );
    if (!session) throw new NotFoundException('sesión no encontrada');
    return { ...session, messages: await this.withLiveProposals(viewer, session.messages) };
  }

  private record(
    tx: TenantTx,
    viewer: Viewer,
    entityId: string,
    action: string,
    data: { before?: Prisma.InputJsonValue; after?: Prisma.InputJsonValue },
  ) {
    const userId = requirePerson(viewer);
    return this.audit.record({ tenantId: viewer.tenantId, userId, actorType: 'PERSON', actorId: userId, action, entityType: 'AssistantSession', entityId, ...data }, tx);
  }

  // Las tarjetas de propuesta se guardan con el estado del momento (PENDING);
  // al reabrir la conversación se repintan con el estado real.
  private async withLiveProposals<M extends { data: unknown }>(viewer: Viewer, messages: M[]): Promise<M[]> {
    const ids = new Set<string>();
    for (const m of messages) {
      for (const b of ((m.data as { blocks?: AssistantBlock[] } | null)?.blocks ?? [])) {
        if (PROPOSAL_BLOCKS.has(b.kind) && typeof b.data.id === 'string') ids.add(b.data.id);
      }
    }
    if (ids.size === 0) return messages;
    const live = await this.proposals.statuses(viewer, [...ids]);
    return messages.map((m) => {
      const data = m.data as { blocks?: AssistantBlock[] } | null;
      if (!data?.blocks) return m;
      const blocks = data.blocks.map((b) => {
        const fresh = PROPOSAL_BLOCKS.has(b.kind) ? live.get(String(b.data.id)) : undefined;
        return fresh ? { ...b, data: { ...b.data, status: fresh.status, error: fresh.error } } : b;
      });
      return { ...m, data: { ...data, blocks } };
    });
  }

  // Borra la conversación (los mensajes caen en cascada) y la copia local que
  // guarda Claude para --resume. No se borra mientras está en ejecución.
  async deleteSession(viewer: Viewer, id: string) {
    const session = await this.db.run(viewer.tenantId, (tx) => tx.assistantSession.findFirst({ where: { id, userId: requirePerson(viewer) } }));
    if (!session) throw new NotFoundException('sesión no encontrada');
    if (this.running?.sessionId === id) {
      throw new ConflictException('la conversación está en ejecución; detenla antes de borrarla');
    }
    await this.db.run(viewer.tenantId, (tx) => tx.assistantSession.delete({ where: { id } }));
    await this.attachments.removeSessionFiles(id);
    const transcriptRemoved = this.removeClaudeTranscript(session.claudeSessionId);
    await this.db.run(viewer.tenantId, (tx) => this.record(tx, viewer, id, 'assistant.session.deleted', { after: { transcriptRemoved } }));
  }

  // ~/.claude/projects/<cwd codificado>/<claudeSessionId>.jsonl (CLAUDE_CONFIG_DIR
  // si está definido). Fallar aquí no impide el borrado en la base de datos.
  private removeClaudeTranscript(claudeSessionId: string | null): boolean {
    if (!claudeSessionId || !CLAUDE_SESSION_ID.test(claudeSessionId)) return false;
    try {
      const configDir = this.config.get<string>('CLAUDE_CONFIG_DIR') || join(homedir(), '.claude');
      let cwd = assistantCwd();
      try {
        cwd = realpathSync(cwd);
      } catch {
        // el directorio aún no existe: se usa la ruta tal cual
      }
      const file = join(configDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${claudeSessionId}.jsonl`);
      rmSync(file);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false; // no había copia
      this.logger.warn(`no se pudo borrar la transcripción de Claude: ${(err as Error).message}`);
      return false;
    }
  }

  cancel(viewer: Viewer, sessionId: string) {
    if (!this.running || this.running.sessionId !== sessionId || !isOwn(this.running, viewer)) {
      throw new NotFoundException('no hay ninguna ejecución en curso para esta sesión');
    }
    this.running.stop('cancelled');
  }

  // S5: la memoria sale del cerebro (independiente de --resume).
  private async memory(viewer: Viewer, screen?: Screen): Promise<string> {
    return (await this.contextBuilder.build(viewer, screen ? { screen } : {})).text;
  }

  /**
   * Arranca `claude -p` para un mensaje. Lanza 503/404/409 antes de emitir
   * nada, para que el controlador pueda responder con un código HTTP normal.
   */
  async start(
    viewer: Viewer,
    sessionId: string,
    content: string,
    emit: (event: AssistantStreamEvent) => void,
    model?: string,
    attachmentIds?: string[],
    screen?: Screen,
  ): Promise<AssistantRun> {
    const settings = this.settings;
    if (!settings.enabled) throw new ServiceUnavailableException('el asistente está deshabilitado (ASSISTANT_ENABLED=false)');
    if (this.running) throw new ConflictException('el asistente ya está trabajando en otra petición');

    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    let stopReason: StopReason | null = null;
    // Se fija al leer la sesión (turnos y tiempo dependen del ámbito).
    let limits = settings.limitsFor('all');
    const run: RunningRun = {
      sessionId,
      viewer,
      hide: (text) => text,
      timers: [],
      stop: (reason) => {
        if (stopReason) return;
        stopReason = reason;
        if (run.child) this.terminate(run, settings.killGraceMs);
      },
    };
    // Escrituras cortas: ninguna transacción queda abierta mientras Claude trabaja.
    const db = <T>(fn: (tx: TenantTx) => Promise<T>) => this.db.run(viewer.tenantId, fn);
    const own = { id: sessionId, userId: requirePerson(viewer) };
    // Reserva síncrona: dos peticiones simultáneas no pueden pasar ambas.
    this.running = run;

    try {
      const session = await db((tx) => tx.assistantSession.findFirst({ where: own }));
      if (!session) throw new NotFoundException('sesión no encontrada');
      const isFirst = (await db((tx) => tx.assistantMessage.count({ where: { sessionId } }))) === 0;
      // El ámbito queda fijo en la sesión.
      const scope = sessionScope(session.scope);
      const modelId = resolveModel(model ?? session.model, settings.defaultModel);
      run.model = modelId;
      limits = settings.limitsFor(scope);
      // Memoria solo en el primer turno de la conversación (ver withMemory).
      const firstTurn = !session.claudeSessionId;

      // Antes de guardar nada: un «/» no permitido responde 400.
      const message = toClaudeMessage(content, scopeSkills(scope, Boolean(settings.pluginDir)));

      // Lo que puede hacer ahora mismo la persona es lo que puede su asistente.
      const person = await this.identity.of(viewer);
      if (!person) throw new ForbiddenException('no puedes usar el asistente');
      const tools = toolsFor(scope, person.access.permissions, person.policies);

      const files = await this.attachments.load(viewer, sessionId, attachmentIds ?? []);

      // Toda la memoria al empezar; después, solo si pasa a ver otra competencia u otro producto.
      const moved = moveTo(session.context, screen);
      const remembers = person.access.permissions.has('cerebro.ver');
      const now: Viewer = { ...viewer, permissions: person.access.permissions };
      const memory = firstTurn && remembers ? await this.memory(now, screen) : moved ? await this.contextBuilder.forScreen(now, moved.screen) : '';

      const messageId = await db(async (tx) => {
        const { id } = await tx.assistantMessage.create({
          data: {
            sessionId,
            role: 'USER',
            content,
            ...(files.length ? { data: { attachments: files.map(({ id, name, mime }) => ({ id, name, mime })) } } : {}),
          },
        });
        await this.record(tx, viewer, sessionId, 'assistant.message', { after: { role: 'USER', length: content.length } });
        await tx.assistantSession.update({
          where: { id: sessionId },
          data: {
            status: 'RUNNING',
            // Chat en blanco: el título sale del primer mensaje.
            ...(isFirst && session.title === UNTITLED_SESSION ? { title: titleFromMessage(content) } : {}),
            ...(modelId !== session.model ? { model: modelId } : {}),
            ...(moved ? { context: moved } : {}),
          },
        });
        return id;
      });

      const cwd = assistantCwd();
      mkdirSync(cwd, { recursive: true });
      const text = firstTurn || memory ? withMemory(memory, message) : message;
      // Con archivos, la entrada es una línea JSON con los bloques.
      const input = files.length ? attachmentInput(text, files) : text;
      const args = buildClaudeArgs({
        prompt: input,
        streamInput: files.length > 0,
        scope,
        sessionId,
        model: modelId,
        systemPrompt: buildSystemPrompt(scope, Boolean(settings.pluginDir), undefined, tools),
        mcpServerPath: settings.mcpServerPath,
        maxTurns: limits.maxTurns,
        resumeSessionId: session.claudeSessionId,
        pluginDir: settings.pluginDir,
        tooling: { tools, web: scopeDef(scope).web, skills: scopeSkills(scope, Boolean(settings.pluginDir)) },
      });
      const actor = { sessionId, scope, runId: messageId };
      const tokenMs = limits.timeoutMs + 2 * settings.killGraceMs;
      const agentToken = tools.length ? await this.identity.token(person, actor, tokenMs) : scopeDef(scope).web ? await this.identity.searchToken(person, actor, tokenMs) : null;
      const env = buildClaudeEnv(process.env, { apiUrl: settings.apiUrl, agentToken });
      run.hide = hideSecrets(env);
      run.child = this.spawner(settings.claudeBin, args, { env, cwd, input });
    } catch (err) {
      this.running = null;
      await db((tx) => tx.assistantSession.updateMany({ where: { ...own, status: 'RUNNING' }, data: { status: 'ERROR' } }))
        .catch(() => undefined);
      throw err;
    }

    if (stopReason) this.terminate(run, settings.killGraceMs);
    void this.pump(run, emit, limits.timeoutMs, () => stopReason)
      .catch(async (err: Error) => {
        this.logger.error(`fallo del asistente: ${err.message}`);
        run.child?.kill('SIGKILL');
        const message = 'Error interno del asistente.';
        await db((tx) => tx.assistantMessage.create({ data: { sessionId, role: 'SYSTEM', content: message, data: { code: 'internal' } } }))
          .catch(() => undefined);
        await db((tx) => tx.assistantSession.update({ where: { id: sessionId }, data: { status: 'ERROR' } }))
          .catch(() => undefined);
        emit({ type: 'error', code: 'internal', message });
      })
      .finally(() => {
        for (const t of run.timers) clearTimeout(t);
        if (this.running === run) this.running = null;
        resolveDone();
      });
    return { done, cancel: (reason = 'cancelled') => run.stop(reason) };
  }

  // SIGTERM; si sigue vivo tras la espera, SIGKILL; si ni así cierra,
  // se abandona para no dejar el lock tomado para siempre.
  private terminate(run: RunningRun, graceMs: number) {
    const child = run.child as ClaudeChild;
    child.kill('SIGTERM');
    const kill = setTimeout(() => {
      child.kill('SIGKILL');
      const giveUp = setTimeout(() => {
        this.logger.error('claude no terminó tras SIGKILL: se abandona el proceso');
        run.abandon?.();
      }, graceMs);
      giveUp.unref();
      run.timers.push(giveUp);
    }, graceMs);
    kill.unref();
    run.timers.push(kill);
  }

  private async pump(
    run: RunningRun,
    emit: (event: AssistantStreamEvent) => void,
    timeoutMs: number,
    stopReason: () => StopReason | null,
  ) {
    const db = <T>(fn: (tx: TenantTx) => Promise<T>) => this.db.run(run.viewer.tenantId, fn);
    const child = run.child as ClaudeChild;
    const parser = new ClaudeStreamParser();
    const knowledge: AssistantKnowledgeCard[] = [];
    const blocks: AssistantBlock[] = [];
    let finalEvent: AssistantStreamEvent | null = null;
    let usage: AssistantUsage | undefined;
    let stderr = '';
    // Una escritura detrás de otra: conservan el orden y no agotan las conexiones.
    let writes: Promise<unknown> = Promise.resolve();
    const save = (fn: (tx: TenantTx) => Promise<unknown>) => {
      writes = writes.then(() => db(fn)).catch((err: Error) => this.logger.warn(`mensaje sin guardar: ${err.message}`));
    };

    const timer = setTimeout(() => run.stop('timeout'), timeoutMs);
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-STDERR_BUFFER);
    });

    const closed = new Promise<number | null>((resolveClose) => {
      child.on('close', (code) => resolveClose(code));
      child.on('error', (err) => {
        stderr = err.message;
        resolveClose(-1);
      });
      run.abandon = () => {
        rl.close();
        resolveClose(null);
      };
    });

    const rl = createInterface({ input: child.stdout });
    for await (const line of rl) {
      for (const event of parser.push(run.hide(line))) {
        if (event.type === 'session') {
          save((tx) => tx.assistantSession.update({ where: { id: run.sessionId }, data: { claudeSessionId: event.claudeSessionId } }));
          continue;
        }
        if (event.type === 'done' || event.type === 'error') {
          finalEvent = event.type === 'error' ? { ...event, code: 'claude_error' } : { ...event, model: run.model };
          if (event.type === 'done') usage = event.usage;
          continue;
        }
        if (event.type === 'tool_result') {
          save((tx) =>
            tx.assistantMessage.create({
              data: {
                sessionId: run.sessionId,
                role: 'TOOL',
                toolName: event.name,
                content: event.summary,
                data: { isError: event.isError },
              },
            }),
          );
        }
        if (event.type === 'knowledge') knowledge.push(...event.items);
        if (event.type === 'block') blocks.push({ kind: event.kind, data: event.data });
        emit(event);
      }
    }
    const code = await closed;
    clearTimeout(timer);
    for (const t of run.timers) clearTimeout(t);

    const reason = stopReason();
    if (reason === 'timeout') {
      finalEvent = { type: 'error', code: 'timeout', message: 'El asistente tardó demasiado y se detuvo.' };
    } else if (reason === 'cancelled') {
      finalEvent = { type: 'error', code: 'cancelled', message: 'Detenido por la persona.' };
    } else if (reason === 'access_lost') {
      finalEvent = { type: 'error', code: 'access_lost', message: 'La respuesta se detuvo porque tu sesión se cerró o cambiaron tus permisos. Vuelve a entrar y envía otro mensaje.' };
    } else if (!finalEvent) {
      this.logger.warn(`claude terminó sin resultado (code ${code}): ${run.hide(stderr).slice(-STDERR_TAIL)}`);
      finalEvent = {
        type: 'error',
        code: 'process_failed',
        message: `Claude terminó inesperadamente (código ${code}).`,
      };
    }

    await writes;
    const hasCards = knowledge.length > 0 || blocks.length > 0;
    // El uso solo se guarda si hay respuesta que lo lleve (texto o tarjetas).
    const withUsage = (parser.text || hasCards) && usage;
    const data: Prisma.InputJsonValue | undefined =
      hasCards || withUsage
        ? ({
            ...(knowledge.length ? { knowledge } : {}),
            ...(blocks.length ? { blocks } : {}),
            ...(withUsage ? { usage, model: run.model } : {}),
          } as unknown as Prisma.InputJsonValue)
        : undefined;
    // Cada mensaje en su transacción: la hora de creación los ordena.
    if (parser.text || data) {
      await db((tx) =>
        tx.assistantMessage.create({ data: { sessionId: run.sessionId, role: 'ASSISTANT', content: parser.text, data } }),
      );
    }
    if (finalEvent.type === 'error') {
      const { message, code } = finalEvent as { message: string; code?: string };
      await db((tx) =>
        tx.assistantMessage.create({ data: { sessionId: run.sessionId, role: 'SYSTEM', content: message, data: { code: code ?? 'error' } } }),
      );
    }
    const status = finalEvent.type === 'error' && reason !== 'cancelled' && reason !== 'access_lost' ? 'ERROR' : 'IDLE';
    await db((tx) =>
      tx.assistantSession.update({
        where: { id: run.sessionId },
        data: { status, ...(parser.claudeSessionId ? { claudeSessionId: parser.claudeSessionId } : {}) },
      }),
    );
    emit(finalEvent);
  }
}

const isOwn = (run: RunningRun, viewer: Viewer) => run.viewer.tenantId === viewer.tenantId && run.viewer.userId === viewer.userId;
