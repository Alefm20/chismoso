// Va primero: registra las skills de ejemplo antes de cargar el asistente.
import { TEST_SKILL, testSkillsSource } from '../src/modules/assistant/scopes/test-skills.js';
import { CHAT_SKILLS } from '../src/modules/assistant/scopes/scope-skills.js';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { AssistantService } from '../src/modules/assistant/assistant.service.js';
import { buildSkillPlugins } from '../src/modules/assistant/chat-loader.js';
import { RETIRED_TOOLS } from '../src/modules/assistant/scopes/test-plan-table.js';
import { SCOPE_KEYS } from '../src/modules/assistant/scopes/scope-keys.js';
import { SummaryService } from '../src/modules/summary/summary.service.js';
import { CLAUDE_SPAWNER, type ClaudeChild, type ClaudeSpawner } from '../src/modules/assistant/runtime/claude-spawner.js';
import { agentSession } from './helpers/agent-session.js';
import { ownerSession } from './helpers/owner-session.js';
import { until } from './helpers/sse.js';
import { purgeAudit } from './helpers/purge-audit.js';

// Slice S4 (DEC-042/DEC-041): chat del asistente. El subproceso `claude -p`
// se sustituye por uno falso: los tests nunca lanzan Claude de verdad.
class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed: NodeJS.Signals | null = null;
  signals: NodeJS.Signals[] = [];
  // 'none': obedece SIGTERM; 'term': ignora SIGTERM (solo muere con SIGKILL);
  // 'all': ignora todo y nunca emite close (salvaguarda).
  ignore: 'none' | 'term' | 'all' = 'none';
  kill(signal: NodeJS.Signals = 'SIGTERM') {
    this.signals.push(signal);
    this.killed ??= signal;
    if (this.ignore === 'all' || (this.ignore === 'term' && signal !== 'SIGKILL')) return true;
    this.finish(null);
    return true;
  }
  line(o: unknown) {
    this.stdout.write(`${JSON.stringify(o)}\n`);
  }
  finish(code: number | null) {
    if (this.stdout.writableEnded) return;
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit('close', code));
  }
}

const SCRIPTED = (c: FakeChild) => {
  c.line({ type: 'system', subtype: 'init', session_id: 'claude-sess-1' });
  c.line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Te propongo ' } } });
  c.line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'un tema.' } } });
  c.line({
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: 'Te propongo un tema.' },
        { type: 'tool_use', id: 'tu1', name: 'mcp__chismoso__knowledge_context', input: { focus: 'neveras' } },
      ],
    },
  });
  c.line({
    type: 'user',
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tu1',
          content: [{ type: 'text', text: JSON.stringify({ text: 'nada', empty: true }) }],
        },
      ],
    },
  });
  c.line({ type: 'result', subtype: 'success', is_error: false, session_id: 'claude-sess-1' });
  c.finish(0);
};

function parseSse(text: string) {
  return text
    .split('\n\n')
    .filter((b) => b.trim())
    .map((b) => JSON.parse(b.split('\n').find((l) => l.startsWith('data: '))!.slice(6)) as { type: string } & Record<string, unknown>);
}

describe('Assistant (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let session: Awaited<ReturnType<typeof ownerSession>>;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => session.http(app);
  const plugin = async () => (await agentSession(prisma, session.user, session.tenantId)).headers;
  const calls: { command: string; args: string[]; env: Record<string, string>; input: string; child: FakeChild }[] = [];
  let behaviour: (c: FakeChild) => void = SCRIPTED;

  const spawner: ClaudeSpawner = (command, args, options) => {
    const child = new FakeChild();
    calls.push({ command, args, env: options.env, input: options.input, child });
    setImmediate(() => behaviour(child));
    return child as unknown as ClaudeChild;
  };

  async function cleanup() {
    await prisma.assistantSession.deleteMany({});
    await purgeAudit(prisma, { entityType: 'AssistantSession' });
  }

  async function newSession() {
    const res = await http()
      .post('/assistant/sessions')
      .set('x-client-key', webKey())
      .send({})
      .expect(201);
    return res.body.id as string;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    process.env.ASSISTANT_TIMEOUT_MS = '400';
    // S5: el ámbito por defecto (all) usa el límite de investigación.
    process.env.ASSISTANT_TIMEOUT_RESEARCH_MS = '400';
    process.env.ASSISTANT_KILL_GRACE_MS = '100';
    process.env.DATABASE_URL_SHOULD_NOT_LEAK = 'x';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLAUDE_SPAWNER)
      .useValue(spawner)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    session = await ownerSession();
    prisma = await createOwnerPrisma();
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
    await session.cleanup();
    delete process.env.ASSISTANT_TIMEOUT_MS;
    delete process.env.ASSISTANT_TIMEOUT_RESEARCH_MS;
    delete process.env.ASSISTANT_KILL_GRACE_MS;
  });

  beforeEach(() => {
    behaviour = SCRIPTED;
    calls.length = 0;
  });

  it('crea, lista y obtiene sesiones con auditoría', async () => {
    const id = await newSession();
    const list = await http().get('/assistant/sessions').set('x-client-key', webKey()).expect(200);
    expect(list.body.find((s: { id: string }) => s.id === id).title).toBe('Nueva conversación');
    const one = await http().get(`/assistant/sessions/${id}`).set('x-client-key', webKey()).expect(200);
    expect(one.body.messages).toEqual([]);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'assistant.session.created', entityId: id } });
    expect(audit).not.toBeNull();
  });

  it('rechaza el formulario antiguo y el mensaje demasiado largo', async () => {
    await http().post('/assistant/sessions').set('x-client-key', webKey()).send({ context: { objective: 'X' } }).expect(400);
    const id = await newSession();
    await http()
      .post(`/assistant/sessions/${id}/messages`)
      .set('x-client-key', webKey())
      .send({ content: 'a'.repeat(4001) })
      .expect(400);
  });

  it('chat en blanco: titula con el primer mensaje', async () => {
    const created = await http().post('/assistant/sessions').set('x-client-key', webKey()).send({}).expect(201);
    expect(created.body.title).toBe('Nueva conversación');
    const id = created.body.id as string;
    await http()
      .post(`/assistant/sessions/${id}/messages`)
      .set('x-client-key', webKey())
      .send({ content: 'Compara precios de neveras' })
      .expect(200);
    const prompt = calls[0].args[calls[0].args.indexOf('--append-system-prompt') + 1];
    expect(prompt).toContain('Eres el asistente de Chismoso');
    expect(prompt).not.toMatch(/\{\{\w+\}\}/); // sin huecos de plantilla
    const one = await http().get(`/assistant/sessions/${id}`).set('x-client-key', webKey()).expect(200);
    expect(one.body.title).toBe('Compara precios de neveras');
    // El segundo mensaje ya no cambia el título.
    await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'otra cosa' }).expect(200);
    const again = await http().get(`/assistant/sessions/${id}`).set('x-client-key', webKey()).expect(200);
    expect(again.body.title).toBe('Compara precios de neveras');
  });

  it('DELETE /sessions/:id borra la conversación y sus mensajes, con auditoría; 404 si no existe', async () => {
    const id = await newSession();
    await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'hola' }).expect(200);
    await http().delete(`/assistant/sessions/${id}`).set('x-client-key', webKey()).expect(204);
    await http().get(`/assistant/sessions/${id}`).set('x-client-key', webKey()).expect(404);
    expect(await prisma.assistantMessage.count({ where: { sessionId: id } })).toBe(0);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'assistant.session.deleted', entityId: id } });
    expect(audit).not.toBeNull();
    await http().delete(`/assistant/sessions/${id}`).set('x-client-key', webKey()).expect(404);
    await request(app.getHttpServer()).delete(`/assistant/sessions/${id}`).set(await plugin()).expect(403);
  });

  it('el plugin no puede usar el asistente', async () => {
    await request(app.getHttpServer()).get('/assistant/sessions').set(await plugin()).expect(403);
  });

  it('streamea eventos SSE, persiste mensajes y guarda el id de Claude para --resume', async () => {
    const id = await newSession();
    const res = await http()
      .post(`/assistant/sessions/${id}/messages`)
      .set('x-client-key', webKey())
      .send({ content: 'Búscame neveras' })
      .expect(200)
      .expect('content-type', /text\/event-stream/);
    const events = parseSse(res.text);
    expect(events.map((e) => e.type)).toEqual(['text', 'text', 'tool_use', 'tool_result', 'done']);


    const args = calls[0].args;
    // El prompt va por stdin, no en argv.
    // Primer turno: la memoria va antepuesta al mensaje (nunca en argv).
    expect(calls[0].input).toContain('<memoria>');
    expect(calls[0].input.endsWith('## Mensaje de la persona\nBúscame neveras')).toBe(true);
    expect(args).not.toContain('Búscame neveras');
    expect(args).not.toContain('--resume');

    expect(calls[0].env.DATABASE_URL).toBeUndefined();
    expect(calls[0].env.WEB_CLIENT_KEY).toBeUndefined();
    expect(calls[0].env.CHISMOSO_API_URL).toMatch(/^http:\/\//);

    const session = await http().get(`/assistant/sessions/${id}`).set('x-client-key', webKey()).expect(200);
    expect(session.body.claudeSessionId).toBe('claude-sess-1');
    expect(session.body.status).toBe('IDLE');
    expect(session.body.messages.map((m: { role: string }) => m.role)).toEqual(['USER', 'TOOL', 'ASSISTANT']);
    const assistant = session.body.messages[2];
    expect(assistant.content).toBe('Te propongo un tema.');


    // Segundo mensaje: continúa la conversación con --resume.
    await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'otra' }).expect(200);
    expect(calls[1].args[calls[1].args.indexOf('--resume') + 1]).toBe('claude-sess-1');
    // Segundo turno: solo el mensaje, sin reenviar la memoria.
    expect(calls[1].input).toBe('otra');
    expect(await prisma.auditEvent.count({ where: { action: 'assistant.message', entityId: id } })).toBe(2);
  });

  it('GET /assistant/scopes lista ámbitos con sus tools y los tres modelos (solo web)', async () => {
    const res = await http().get('/assistant/scopes').set('x-client-key', webKey()).expect(200);
    expect(res.body.models.map((m: { id: string }) => m.id)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
    expect(res.body.defaultModel).toBe('claude-sonnet-5-5');
    const keys = res.body.scopes.map((s: { key: string }) => s.key);
    expect(keys).toEqual([...SCOPE_KEYS]);
    const summary = res.body.scopes.find((s: { key: string }) => s.key === 'summary');
    expect(summary.paths).toEqual(['/']);
    expect(summary.tools).toContain('knowledge_context');
    expect(res.body.scopes.find((s: { key: string }) => s.key === 'rates').tools).not.toContain('system_health');
    await request(app.getHttpServer()).get('/assistant/scopes').set(await plugin()).expect(403);
  });

  it('GET /assistant/suggestions da hasta 3 tarjetas {label, prompt} por ámbito (solo web)', async () => {
    const get = (q: string) => http().get(`/assistant/suggestions${q}`).set('x-client-key', webKey());
    const all = (await get('?scope=all').expect(200)).body;
    expect(all.scope).toBe('all');
    expect(all.suggestions.length).toBeGreaterThan(0);
    expect(all.suggestions.length).toBeLessThanOrEqual(3);
    for (const s of all.suggestions) {
      expect(typeof s.label).toBe('string');
      expect(typeof s.prompt).toBe('string');
    }
    // Sin scope, `all`.
    expect((await get('').expect(200)).body.scope).toBe('all');
    // Ámbito sin reglas: sus sugerencias fijas, tal cual.
    const scopes = (await http().get('/assistant/scopes').set('x-client-key', webKey()).expect(200)).body.scopes;
    const fixed = scopes.find((s: { key: string }) => s.key === 'settings').suggestions.slice(0, 3);
    const settings = (await get('?scope=settings').expect(200)).body.suggestions;
    expect(settings.map((s: { prompt: string }) => s.prompt)).toEqual(fixed);
    await get('?scope=nope').expect(400);
    await request(app.getHttpServer()).get('/assistant/suggestions').set(await plugin()).expect(403);
  });

  it('GET /assistant/suggestions sin Resumen devuelve las fijas', async () => {
    const summary = app.get(SummaryService);
    const spy = vi.spyOn(summary, 'get').mockRejectedValueOnce(new Error('db caída'));
    try {
      const res = await http().get('/assistant/suggestions?scope=summary').set('x-client-key', webKey()).expect(200);
      const scopes = (await http().get('/assistant/scopes').set('x-client-key', webKey()).expect(200)).body.scopes;
      const fixed = scopes.find((s: { key: string }) => s.key === 'summary').suggestions.slice(0, 3);
      expect(res.body.suggestions.map((s: { prompt: string }) => s.prompt)).toEqual(fixed);
    } finally {
      spy.mockRestore();
    }
  });

  it('GET /assistant/scopes da en el asistente general las skills del repositorio', async () => {
    const res = await http().get('/assistant/scopes').set('x-client-key', webKey()).expect(200);
    const all = res.body.scopes.find((s: { key: string }) => s.key === 'all');
    expect(all.skills.map((s: { name: string }) => s.name)).toEqual(CHAT_SKILLS.filter((s) => s !== TEST_SKILL));
  });

  it('con una skill instalada: sale en scopes y «/skill» se convierte en instrucción (se guarda lo que escribió la persona)', async () => {
    const previous = process.env.ASSISTANT_PLUGIN_DIR;
    const source = testSkillsSource();
    const root = buildSkillPlugins(source, mkdtempSync(join(tmpdir(), 'chismoso-e2e-skills-')));
    process.env.ASSISTANT_PLUGIN_DIR = root;
    try {
      const res = await http().get('/assistant/scopes').set('x-client-key', webKey()).expect(200);
      const all = res.body.scopes.find((s: { key: string }) => s.key === 'all');
      expect(all.skills).toContainEqual({ name: TEST_SKILL, description: `Descripción de ${TEST_SKILL}` });
      const id = await newSession();
      const send = (content: string) => http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content });
      await send('hola').expect(200);
      await send(`  /${TEST_SKILL} neveras`).expect(200);
      expect(calls[1].input).toBe(`Usa la skill \`chismoso-mercado:${TEST_SKILL}\` para esta petición.\nneveras`);
      expect(calls[1].args).toContain('--plugin-dir');
      const saved = await prisma.assistantMessage.findMany({ where: { sessionId: id, role: 'USER' }, orderBy: { createdAt: 'asc' } });
      expect(saved[1].content).toBe(`/${TEST_SKILL} neveras`);
    } finally {
      process.env.ASSISTANT_PLUGIN_DIR = previous;
      for (const d of [source, root]) rmSync(d, { recursive: true, force: true });
    }
  });

  it('un «/» que no es skill del ámbito responde 400 sin lanzar Claude ni guardar nada', async () => {
    const id = await newSession();
    const before = calls.length;
    const res = await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: '/context' }).expect(400);
    expect(res.body.message).toMatch(/no puede empezar por «\/»/);
    expect(calls.length).toBe(before);
    expect(await prisma.assistantMessage.count({ where: { sessionId: id } })).toBe(0);
    const session = await prisma.assistantSession.findUnique({ where: { id } });
    expect(session?.status).toBe('IDLE');
    // El lock queda libre.
    await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'hola' }).expect(200);
  });

  it('con un plugin que no existe todo va sin skills', async () => {
    const previous = process.env.ASSISTANT_PLUGIN_DIR;
    process.env.ASSISTANT_PLUGIN_DIR = '../no-existe';
    try {
      const id = await newSession();
      const send = (content: string) => http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content });
      await send(`/${TEST_SKILL}`).expect(400);
      await send('hola').expect(200);
      const at = (f: string) => calls[0].args[calls[0].args.indexOf(f) + 1];
      expect(at('--allowedTools')).not.toContain('Skill');
      expect(at('--tools')).not.toContain('Skill');
      expect(at('--append-system-prompt')).not.toMatch(/herramienta Skill|chismoso-mercado/);
      expect(calls[0].args).not.toContain('--plugin-dir');
      const res = await http().get('/assistant/scopes').set('x-client-key', webKey()).expect(200);
      const all = res.body.scopes.find((s: { key: string }) => s.key === 'all');
    expect(all.skills.map((s: { name: string }) => s.name)).toEqual(CHAT_SKILLS.filter((s) => s !== TEST_SKILL));
    } finally {
      process.env.ASSISTANT_PLUGIN_DIR = previous;
    }
  });

  it('el ámbito y el modelo de la sesión llegan a claude (--model, tools filtradas)', async () => {
    const created = await http()
      .post('/assistant/sessions')
      .set('x-client-key', webKey())
      .send({ scope: 'rates', model: 'claude-haiku-5-5' })
      .expect(201);
    expect(created.body.scope).toBe('rates');
    expect(created.body.model).toBe('claude-haiku-5-5');
    const before = calls.length;
    await http().post(`/assistant/sessions/${created.body.id}/messages`).set('x-client-key', webKey()).send({ content: 'hola' }).expect(200);
    const args = calls[before].args;
    const at = (f: string) => args[args.indexOf(f) + 1];
    expect(at('--model')).toBe('claude-haiku-5-5');
    expect(at('--tools')).toBe('');
    expect(at('--allowedTools')).not.toMatch(/Skill|WebSearch/);
    expect(at('--allowedTools')).toContain('mcp__chismoso__knowledge_context');
    expect(at('--allowedTools')).not.toContain('system_health');
    expect(JSON.parse(at('--mcp-config')).mcpServers.chismoso.env.CHISMOSO_TOOLS).toContain('knowledge_context');
    expect(at('--append-system-prompt')).not.toContain('- system_health:');
    // Cambiar de modelo desde un mensaje lo guarda en la sesión.
    await http()
      .post(`/assistant/sessions/${created.body.id}/messages`)
      .set('x-client-key', webKey())
      .send({ content: 'otra', model: 'claude-opus-5-5' })
      .expect(200);
    expect(calls[before + 1].args[calls[before + 1].args.indexOf('--model') + 1]).toBe('claude-opus-5-5');
    const saved = await prisma.assistantSession.findUnique({ where: { id: created.body.id } });
    expect(saved?.model).toBe('claude-opus-5-5');
  });

  it('una sesión guardada con un ámbito retirado solo lee: ni web, ni propuestas, ni skills', async () => {
    const old = await prisma.assistantSession.create({ data: { userId: session.user.id, title: 'Antigua', scope: 'profile', context: {} } });
    await http().post(`/assistant/sessions/${old.id}/messages`).set('x-client-key', webKey()).send({ content: 'hola' }).expect(200);
    const at = (f: string) => calls[0].args[calls[0].args.indexOf(f) + 1];
    expect(at('--tools')).toBe('');
    expect(at('--allowedTools').split(',').sort()).toEqual(
      [...RETIRED_TOOLS].sort().map((x) => `mcp__chismoso__${x}`),
    );
    expect(JSON.parse(at('--mcp-config')).mcpServers.chismoso.env.CHISMOSO_TOOLS.split(',').sort()).toEqual([...RETIRED_TOOLS].sort());
    expect(at('--append-system-prompt')).toMatch(/pantalla que ya no existe/);
  });

  it('rechaza ámbitos y modelos fuera del catálogo (400)', async () => {
    await http().post('/assistant/sessions').set('x-client-key', webKey()).send({ scope: 'root' }).expect(400);
    await http().post('/assistant/sessions').set('x-client-key', webKey()).send({ model: 'claude-fable-5-2' }).expect(400);
  });

  it('sin ámbito la sesión es `all` y usa Sonnet 5.5 (compatibilidad con sesiones anteriores)', async () => {
    const created = await http().post('/assistant/sessions').set('x-client-key', webKey()).send({}).expect(201);
    expect(created.body.scope).toBe('all');
    const before = calls.length;
    await http().post(`/assistant/sessions/${created.body.id}/messages`).set('x-client-key', webKey()).send({ content: 'hola' }).expect(200);
    const args = calls[before].args;
    expect(args[args.indexOf('--model') + 1]).toBe('claude-sonnet-5-5');
    expect(args[args.indexOf('--allowedTools') + 1]).toContain('propose_plan');
  });

  it('409 si ya hay un subproceso corriendo; DELETE /run lo cancela', async () => {
    behaviour = () => undefined; // se queda colgado hasta que lo maten
    const a = await newSession();
    const b = await newSession();
    const first = http().post(`/assistant/sessions/${a}/messages`).set('x-client-key', webKey()).send({ content: 'uno' });
    const firstDone = first.then((r) => r);
    await new Promise((r) => setTimeout(r, 100));
    await http().post(`/assistant/sessions/${b}/messages`).set('x-client-key', webKey()).send({ content: 'dos' }).expect(409);
    await http().delete(`/assistant/sessions/${b}/run`).set('x-client-key', webKey()).expect(404);
    // No se puede borrar una conversación en ejecución.
    await http().delete(`/assistant/sessions/${a}`).set('x-client-key', webKey()).expect(409);
    await http().delete(`/assistant/sessions/${a}/run`).set('x-client-key', webKey()).expect(204);
    const res = await firstDone;
    const events = parseSse(res.text);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'cancelled' });
    expect(calls[0].child.killed).toBe('SIGTERM');
    const s = await prisma.assistantSession.findUnique({ where: { id: a } });
    expect(s?.status).toBe('IDLE');
    // Liberado: ya se puede lanzar otro.
    behaviour = SCRIPTED;
    await http().post(`/assistant/sessions/${b}/messages`).set('x-client-key', webKey()).send({ content: 'dos' }).expect(200);
  });

  it('timeout: mata el proceso y emite error', async () => {
    behaviour = () => undefined;
    const id = await newSession();
    const res = await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'x' }).expect(200);
    expect(parseSse(res.text).at(-1)).toMatchObject({ type: 'error', code: 'timeout' });
    expect(calls[0].child.killed).toBe('SIGTERM');
    const s = await prisma.assistantSession.findUnique({ where: { id }, include: { messages: true } });
    expect(s?.status).toBe('ERROR');
    expect(s?.messages.some((m) => m.role === 'SYSTEM')).toBe(true);
  });

  it('un mensaje que empieza por -- va por stdin y nunca es un elemento de argv', async () => {
    const id = await newSession();
    const content = '--dangerously-skip-permissions --mcp-config={}';
    await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content }).expect(200);
    expect(calls[0].input.endsWith(content)).toBe(true);
    expect(calls[0].args.some((a) => a.includes('--dangerously-skip-permissions'))).toBe(false);
  });

  it('timeout: si el proceso ignora SIGTERM escala a SIGKILL', async () => {
    behaviour = (c) => (c.ignore = 'term');
    const id = await newSession();
    const res = await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'x' }).expect(200);
    expect(parseSse(res.text).at(-1)).toMatchObject({ type: 'error', code: 'timeout' });
    expect(calls[0].child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    const st = await http().get('/assistant/status').set('x-client-key', webKey()).expect(200);
    expect(st.body.running).toBeNull();
  });

  it('salvaguarda: libera el lock aunque el proceso nunca emita close', async () => {
    behaviour = (c) => (c.ignore = 'all');
    const id = await newSession();
    const res = await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'x' }).expect(200);
    expect(parseSse(res.text).at(-1)).toMatchObject({ type: 'error', code: 'timeout' });
    expect(calls[0].child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    const s = await prisma.assistantSession.findUnique({ where: { id } });
    expect(s?.status).toBe('ERROR');
    behaviour = SCRIPTED;
    await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'y' }).expect(200);
  });

  it('si el bombeo falla la sesión queda en ERROR con mensaje SYSTEM', async () => {
    behaviour = (c) => {
      c.stdout.destroy(new Error('boom'));
      setImmediate(() => c.emit('close', 1));
    };
    const id = await newSession();
    const res = await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'x' }).expect(200);
    expect(parseSse(res.text).at(-1)).toMatchObject({ type: 'error', code: 'internal' });
    const s = await prisma.assistantSession.findUnique({ where: { id }, include: { messages: true } });
    expect(s?.status).toBe('ERROR');
    expect(s?.messages.some((m) => m.role === 'SYSTEM')).toBe(true);
  });

  it('onModuleDestroy mata el subproceso en curso', async () => {
    behaviour = () => undefined;
    const id = await newSession();
    const pending = http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'x' }).then((r) => r);
    await until(() => calls.length === 1, 'arranca Claude');
    app.get(AssistantService).onModuleDestroy();
    await pending;
    expect(calls[0].child.signals).toContain('SIGKILL');
  });

  it('503 cuando el asistente está deshabilitado', async () => {
    const id = await newSession();
    process.env.ASSISTANT_ENABLED = 'false';
    try {
      await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', webKey()).send({ content: 'x' }).expect(503);
      const st = await http().get('/assistant/status').set('x-client-key', webKey()).expect(200);
      expect(st.body).toEqual({ enabled: false, running: null });
    } finally {
      delete process.env.ASSISTANT_ENABLED;
    }
    expect(calls).toHaveLength(0);
  });
});
