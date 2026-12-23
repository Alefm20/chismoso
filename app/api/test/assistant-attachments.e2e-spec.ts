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
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { pdfWithText } from './helpers/minimal-pdf.js';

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
  let prisma: PrismaService;
  let dir: string;
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const plugin = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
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
  const newSession = async () => (await http().post('/assistant/sessions').set('x-client-key', web()).send({ scope: 'profile' }).expect(201)).body.id as string;
  const attach = (id: string, data: Buffer, filename: string, key = web()) =>
    http().post(`/assistant/sessions/${id}/attachments`).set('x-client-key', key).attach('file', data, { filename });

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    dir = mkdtempSync(join(tmpdir(), 'findwork-attach-'));
    process.env.RESUME_STORAGE_DIR = dir;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(CLAUDE_SPAWNER).useValue(spawner).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.assistantSession.deleteMany({});
  });

  afterAll(async () => {
    await prisma.assistantSession.deleteMany({});
    await prisma.auditEvent.deleteMany({ where: { entityType: { in: ['AssistantSession', 'AssistantAttachment'] } } });
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('solo la persona adjunta, y solo tipos admitidos', async () => {
    const id = await newSession();
    await attach(id, pdfWithText('Oferta'), 'oferta.pdf', plugin()).expect(403);
    await attach(id, Buffer.from('<html>'), 'x.html').expect(400);
  });

  it('la foto de una versión tiene que ser una imagen de esa conversación', async () => {
    const id = await newSession();
    const doc = (await attach(id, pdfWithText('Oferta'), 'oferta.pdf').expect(201)).body;
    await http()
      .post('/profile/resume')
      .set('x-client-key', web())
      .attach('file', pdfWithText('Ana Ruiz\nana@mail.com\nPerfil\nTexto'), { filename: 'cv.pdf', contentType: 'application/pdf' })
      .expect(201);
    await http()
      .put('/profile/resume-draft')
      .set('x-client-key', plugin())
      .send({ content: { header: { name: 'Ana Ruiz', title: 'Dev', email: 'ana@mail.com' }, sections: [{ type: 'text', title: 'Perfil', paragraphs: ['Texto'] }] } })
      .expect(200);
    await http()
      .put('/profile/resume-brief')
      .set('x-client-key', plugin())
      .send({ purpose: 'GENERAL', target: 'Dev', sections: Object.fromEntries(['contact', 'profile', 'experience', 'education', 'hardSkills', 'softSkills', 'projects', 'languages', 'certifications'].map((k) => [k, { status: 'done' }])) })
      .expect(200);
    const plan = { template: 'mi-diseno', approach: 'a', reason: 'b' };
    const propose = (photoAttachmentId: string, sessionId?: string) =>
      http().post('/assistant/proposals').set('x-client-key', plugin()).send({ tool: 'resume_version', sessionId, params: { focus: 'x', plan, photoAttachmentId } });
    await propose(doc.id, id).expect(400);
    await propose(doc.id, await newSession()).expect(404);
    await propose(doc.id).expect(400);
    await prisma.resumeMaster.deleteMany();
    await prisma.resumeBrief.deleteMany();
    await prisma.resumeDocument.deleteMany();
  }, 60_000);

  it('el adjunto viaja con el mensaje, no sirve en otra conversación y se borra con ella', async () => {
    const id = await newSession();
    const file = (await attach(id, pdfWithText('Oferta'), 'oferta.pdf').expect(201)).body;
    expect(file).toMatchObject({ name: 'oferta.pdf', mime: 'application/pdf' });

    const other = await newSession();
    await http().post(`/assistant/sessions/${other}/messages`).set('x-client-key', web()).send({ content: 'hola', attachmentIds: [file.id] }).expect(404);
    expect(await prisma.assistantMessage.count({ where: { sessionId: other } })).toBe(0);

    await http().post(`/assistant/sessions/${id}/messages`).set('x-client-key', web()).send({ content: 'Mira la oferta', attachmentIds: [file.id] }).expect(200);
    const call = calls.at(-1)!;
    expect(call.args.join(' ')).toContain('--input-format stream-json');
    const content = JSON.parse(call.input).message.content;
    expect(content[0]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf' } });
    expect(content.at(-1).text).toContain(file.id);
    const saved = await prisma.assistantMessage.findFirst({ where: { sessionId: id, role: 'USER' } });
    expect(saved?.data).toEqual({ attachments: [{ id: file.id, name: 'oferta.pdf', mime: 'application/pdf' }] });

    expect(readdirSync(join(dir, 'attachments', id))).toHaveLength(1);
    await http().delete(`/assistant/sessions/${id}`).set('x-client-key', web()).expect(204);
    expect(existsSync(join(dir, 'attachments', id))).toBe(false);
    expect(await prisma.assistantAttachment.count({ where: { sessionId: id } })).toBe(0);
  });
});
