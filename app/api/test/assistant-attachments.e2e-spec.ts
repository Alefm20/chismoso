import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { CLAUDE_SPAWNER, type ClaudeChild, type ClaudeSpawner } from '../src/modules/assistant/runtime/claude-spawner.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { pdfWithText } from './helpers/minimal-pdf.js';
import { agentSession } from './helpers/agent-session.js';
import { ownerSession } from './helpers/owner-session.js';
import { purgeAudit } from './helpers/purge-audit.js';

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill() {
    return true;
  }
  finish() {
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit('close', 0));
  }
}

describe('Adjuntos del chat (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let session: Awaited<ReturnType<typeof ownerSession>>;
  let dir: string;
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => session.http(app);
  const calls: { args: string[]; input: string }[] = [];
  const spawner: ClaudeSpawner = (_c, args, options) => {
    const child = new FakeChild();
    calls.push({ args, input: options.input });
    setImmediate(() => {
      child.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'att-1' })}\n`);
      child.finish();
    });
    return child as unknown as ClaudeChild;
  };
  const newSession = async () => (await http().post('/assistant/sessions').set('x-client-key', web()).send({ scope: 'agent' }).expect(201)).body.id as string;
  const attach = (id: string, data: Buffer, filename: string) =>
    http().post(`/assistant/sessions/${id}/attachments`).set('x-client-key', web()).attach('file', data, { filename });

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    dir = mkdtempSync(join(tmpdir(), 'chismoso-attach-'));
    process.env.RESUME_STORAGE_DIR = dir;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(CLAUDE_SPAWNER).useValue(spawner).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    session = await ownerSession();
    prisma = await createOwnerPrisma();
    await prisma.assistantSession.deleteMany({});
  });

  afterAll(async () => {
    await prisma.assistantSession.deleteMany({});
    await purgeAudit(prisma, { entityType: { in: ['AssistantSession', 'AssistantAttachment'] } });
    await app.close();
    await prisma.$disconnect();
    await session.cleanup();
    rmSync(dir, { recursive: true, force: true });
  });

  it('solo la persona adjunta, y solo tipos admitidos', async () => {
    const id = await newSession();
    const { headers } = await agentSession(prisma, session.user, session.tenantId);
    await request(app.getHttpServer()).post(`/assistant/sessions/${id}/attachments`).set(headers).attach('file', pdfWithText('Lista'), { filename: 'lista.pdf' }).expect(403);
    await attach(id, Buffer.from('<html>'), 'x.html').expect(400);
  });

  it('el adjunto viaja con el mensaje, no sirve en otra conversación y se borra con ella', async () => {
    const id = await newSession();
    const file = (await attach(id, pdfWithText('Lista'), 'lista.pdf').expect(201)).body;
    expect(file).toMatchObject({ name: 'lista.pdf', mime: 'application/pdf' });

    const other = await newSession();
    await http().post(`/assistant/sessions/${other}/messages`).set('x-client-key', web()).send({ content: 'hola', attachmentIds: [file.id] }).expect(404);
    expect(await prisma.assistantMessage.count({ where: { sessionId: other } })).toBe(0);

    await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', web()).send({ content: 'Mira la lista', attachmentIds: [file.id] }).expect(200);
    const call = calls.at(-1)!;
    expect(call.args.join(' ')).toContain('--input-format stream-json');
    const content = JSON.parse(call.input).message.content;
    expect(content[0]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf' } });
    expect(content.at(-1).text).toContain(file.id);
    const saved = await prisma.assistantMessage.findFirst({ where: { sessionId: id, role: 'USER' } });
    expect(saved?.data).toEqual({ attachments: [{ id: file.id, name: 'lista.pdf', mime: 'application/pdf' }] });

    expect(readdirSync(join(dir, 'attachments', id))).toHaveLength(1);
    await http().delete(`/assistant/sessions/${id}`).set('x-client-key', web()).expect(204);
    expect(existsSync(join(dir, 'attachments', id))).toBe(false);
    expect(await prisma.assistantAttachment.count({ where: { sessionId: id } })).toBe(0);
  });
});
