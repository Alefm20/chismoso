import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { pdfWithText } from './helpers/minimal-pdf.js';

// El agente propone; solo la persona (clave web) ejecuta. DEC-075, REQ-003.
describe('Propuestas de acción del asistente (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storageDir: string;
  let resumeId: string;
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const plugin = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  async function cleanup() {
    await prisma.auditEvent.deleteMany({ where: { entityType: { in: ['ActionProposal', 'ProfessionalFact', 'ResumeDocument'] } } });
    await prisma.actionProposal.deleteMany();
    await prisma.professionalFact.deleteMany();
    await prisma.resumeDocument.deleteMany();
    await prisma.candidateProfile.deleteMany();
  }

  async function newFact(content = 'NestJS', kind = 'TECHNOLOGY') {
    const res = await http().post('/profile/facts').set('x-client-key', plugin()).send({ kind, content, origin: 'INFERRED_AGENT' }).expect(201);
    return res.body.id as string;
  }

  const propose = (tool: string, params: Record<string, unknown>) =>
    http().post('/assistant/proposals').set('x-client-key', plugin()).send({ tool, params });
  const confirm = (id: string, key = web()) => http().post(`/assistant/proposals/${id}/confirm`).set('x-client-key', key);
  const reject = (id: string, key = web()) => http().post(`/assistant/proposals/${id}/reject`).set('x-client-key', key);

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    storageDir = mkdtempSync(join(tmpdir(), 'findwork-resumes-'));
    process.env.RESUME_STORAGE_DIR = storageDir;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
    const up = await http()
      .post('/profile/resume')
      .set('x-client-key', web())
      .attach('file', pdfWithText('Hola CV'), { filename: 'cv.pdf', contentType: 'application/pdf' })
      .expect(201);
    resumeId = up.body.id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    rmSync(storageDir, { recursive: true, force: true });
    delete process.env.RESUME_STORAGE_DIR;
  });

  it('el agente crea una propuesta PENDING con un resumen calculado por la API; no expone hash ni parámetros', async () => {
    const factId = await newFact('NestJS');
    const res = await propose('review_fact', { factId, decision: 'CONFIRM' }).expect(201);
    expect(res.body).toMatchObject({ tool: 'review_fact', status: 'PENDING', risk: 'write' });
    expect(res.body.summary).toBe('Confirmar el hecho — Tecnología: «NestJS»');
    expect(res.body).not.toHaveProperty('hash');
    expect(res.body).not.toHaveProperty('params');
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'assistant.proposal.created', entityId: res.body.id } });
    expect(audit?.actorType).toBe('AGENT');
    // Proponer no cambia nada.
    expect((await prisma.professionalFact.findUnique({ where: { id: factId } }))?.status).toBe('PENDING_REVIEW');
  });

  it('solo el agente propone y solo la persona confirma o rechaza', async () => {
    const factId = await newFact('Solo web');
    await http().post('/assistant/proposals').set('x-client-key', web()).send({ tool: 'delete_fact', params: { factId } }).expect(403);
    const p = await propose('delete_fact', { factId }).expect(201);
    await confirm(p.body.id, plugin()).expect(403);
    await reject(p.body.id, plugin()).expect(403);
    expect(await prisma.professionalFact.count({ where: { id: factId } })).toBe(1);
    expect((await prisma.actionProposal.findUnique({ where: { id: p.body.id } }))?.status).toBe('PENDING');
  });

  it('valida la petición: acción desconocida, parámetros inválidos, campos extra y datos inexistentes', async () => {
    const factId = await newFact('Validación');
    await propose('format_disk', {}).expect(400);
    await propose('review_fact', { factId, decision: 'CORRECT' }).expect(400); // falta content
    await propose('review_fact', { factId: 'no-uuid', decision: 'CONFIRM' }).expect(400);
    await propose('review_fact', { factId: '00000000-0000-4000-8000-000000000000', decision: 'CONFIRM' }).expect(404);
    await http().post('/assistant/proposals').set('x-client-key', plugin()).send({ tool: 'delete_fact', params: { factId }, extra: 1 }).expect(400);
  });

  it('confirmar ejecuta como PERSONA, una sola vez', async () => {
    const factId = await newFact('React');
    const p = await propose('review_fact', { factId, decision: 'CONFIRM' }).expect(201);
    const done = await confirm(p.body.id).expect(200);
    expect(done.body.status).toBe('CONFIRMED');
    expect((await prisma.professionalFact.findUnique({ where: { id: factId } }))?.status).toBe('CONFIRMED');
    const factAudit = await prisma.auditEvent.findFirst({ where: { action: 'fact.confirm', entityId: factId } });
    expect(factAudit?.actorType).toBe('PERSON');
    const propAudit = await prisma.auditEvent.findFirst({ where: { action: 'assistant.proposal.confirmed', entityId: p.body.id } });
    expect(propAudit?.actorType).toBe('PERSON');
    await confirm(p.body.id).expect(409); // un solo uso
    await reject(p.body.id).expect(409);
  });

  it('corregir cambia el contenido y el origen pasa a CORRECTED_USER', async () => {
    const factId = await newFact('Node 14');
    const p = await propose('review_fact', { factId, decision: 'CORRECT', content: 'Node.js 22' }).expect(201);
    expect(p.body.summary).toBe('Corregir el hecho — Tecnología: «Node 14» → «Node.js 22»');
    await confirm(p.body.id).expect(200);
    const fact = await prisma.professionalFact.findUnique({ where: { id: factId } });
    expect(fact).toMatchObject({ status: 'CORRECTED', content: 'Node.js 22', origin: 'CORRECTED_USER' });
  });

  it('rechazar la propuesta no toca el dato y ya no se puede confirmar', async () => {
    const factId = await newFact('Vue');
    const p = await propose('review_fact', { factId, decision: 'REJECT' }).expect(201);
    const res = await reject(p.body.id).expect(200);
    expect(res.body.status).toBe('REJECTED');
    expect((await prisma.professionalFact.findUnique({ where: { id: factId } }))?.status).toBe('PENDING_REVIEW');
    await confirm(p.body.id).expect(409);
  });

  it('borrar un hecho es destructivo, lo dice y solo ocurre al confirmar', async () => {
    const factId = await newFact('Hecho a borrar');
    const p = await propose('delete_fact', { factId }).expect(201);
    expect(p.body.risk).toBe('destructive');
    expect(p.body.summary).toMatch(/no se puede deshacer/);
    expect(await prisma.professionalFact.count({ where: { id: factId } })).toBe(1);
    await confirm(p.body.id).expect(200);
    expect(await prisma.professionalFact.count({ where: { id: factId } })).toBe(0);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'fact.deleted', entityId: factId } });
    expect(audit?.actorType).toBe('PERSON');
  });

  it('borrar una versión de CV: describe versión y formato, y elimina fila y archivo al confirmar', async () => {
    const up = await http()
      .post('/profile/resume')
      .set('x-client-key', web())
      .attach('file', pdfWithText('CV para borrar'), { filename: 'cv2.pdf', contentType: 'application/pdf' })
      .expect(201);
    const p = await propose('delete_resume', { resumeId: up.body.id }).expect(201);
    expect(p.body.summary).toMatch(/versión 2 del CV \(PDF/);
    expect(p.body.risk).toBe('destructive');
    await confirm(p.body.id).expect(200);
    expect(await prisma.resumeDocument.count({ where: { id: up.body.id } })).toBe(0);
    expect(await prisma.resumeDocument.count({ where: { id: resumeId } })).toBe(1);
  });

  it('S4: correo a un prospecto — el agente prepara y propone; la clave del plugin no puede confirmar (403) y no hay aprobación', async () => {
    const company = await prisma.company.create({ data: { name: 'Taquería E2E\nPara: jefe@x.com' } });
    const target = await prisma.companyTarget.create({ data: { companyId: company.id, path: 'MANUAL', relationship: 'CLIENT' } });
    const channel = await prisma.contactChannel.create({ data: { companyId: company.id, type: 'EMAIL', value: 'hola@taqueria-e2e.test', sourceUrl: 'https://taqueria-e2e.test/contacto' } });
    try {
      const prep = await http()
        .post(`/company-targets/${target.id}/outreach-email`)
        .set('x-client-key', plugin())
        .send({ contactChannelId: channel.id, subject: 'Vuestra carta', body: 'Hola' })
        .expect(201);
      expect(prep.body).toMatchObject({ to: 'hola@taqueria-e2e.test', subject: 'Vuestra carta', templateKey: null });
      const p = await propose('outreach_email', { draftId: prep.body.draftId }).expect(201);
      expect(p.body.summary.split('\n').filter((l: string) => l.startsWith('Para: '))).toEqual(['Para: hola@taqueria-e2e.test']);
      await confirm(p.body.id, plugin()).expect(403);
      expect((await prisma.actionProposal.findUnique({ where: { id: p.body.id } }))?.status).toBe('PENDING');
      expect(await prisma.outreachApproval.count({ where: { draftId: prep.body.draftId } })).toBe(0);
      expect(await prisma.queuedSend.count({ where: { draftId: prep.body.draftId } })).toBe(0);
    } finally {
      await prisma.auditEvent.deleteMany({ where: { entityType: 'OutreachDraft' } });
      await prisma.outreachDraft.deleteMany({ where: { companyTargetId: target.id } });
      await prisma.contactChannel.deleteMany({ where: { companyId: company.id } });
      await prisma.companyTarget.deleteMany({ where: { companyId: company.id } });
      await prisma.company.deleteMany({ where: { id: company.id } });
    }
  });

  it('si los parámetros guardados se alteran, no se ejecuta y queda FAILED', async () => {
    const mine = await newFact('Original');
    const other = await newFact('Ajeno');
    const p = await propose('delete_fact', { factId: mine }).expect(201);
    await prisma.actionProposal.update({ where: { id: p.body.id }, data: { params: { factId: other } } });
    await confirm(p.body.id).expect(409);
    expect((await prisma.actionProposal.findUnique({ where: { id: p.body.id } }))?.status).toBe('FAILED');
    expect(await prisma.professionalFact.count({ where: { id: { in: [mine, other] } } })).toBe(2);
  });

  it('una propuesta caducada no se ejecuta', async () => {
    const factId = await newFact('Caducada');
    const p = await propose('delete_fact', { factId }).expect(201);
    await prisma.actionProposal.update({ where: { id: p.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await confirm(p.body.id).expect(409);
    expect((await prisma.actionProposal.findUnique({ where: { id: p.body.id } }))?.status).toBe('EXPIRED');
    expect(await prisma.professionalFact.count({ where: { id: factId } })).toBe(1);
  });

  it('si el dato desaparece entre la propuesta y la confirmación, queda FAILED con el motivo', async () => {
    const factId = await newFact('Se va');
    const p = await propose('review_fact', { factId, decision: 'CONFIRM' }).expect(201);
    await prisma.professionalFact.delete({ where: { id: factId } });
    const res = await confirm(p.body.id).expect(200);
    expect(res.body).toMatchObject({ status: 'FAILED', error: 'fact not found' });
    expect(await prisma.auditEvent.count({ where: { action: 'assistant.proposal.failed', entityId: p.body.id } })).toBe(1);
  });

  it('dos confirmaciones a la vez: solo una ejecuta', async () => {
    const factId = await newFact('Carrera');
    const p = await propose('delete_fact', { factId }).expect(201);
    const results = await Promise.all([confirm(p.body.id), confirm(p.body.id)]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect(await prisma.auditEvent.count({ where: { action: 'fact.deleted', entityId: factId } })).toBe(1);
  });

  it('al reabrir la conversación, la tarjeta guardada se repinta con el estado real', async () => {
    const factId = await newFact('Tarjeta');
    const p = await propose('delete_fact', { factId }).expect(201);
    const created = await http().post('/assistant/sessions').set('x-client-key', web()).send({ scope: 'profile' }).expect(201);
    await prisma.assistantMessage.create({
      data: {
        sessionId: created.body.id,
        role: 'ASSISTANT',
        content: 'Te propongo borrarlo.',
        data: { blocks: [{ kind: 'proposal', data: { id: p.body.id, tool: 'delete_fact', summary: p.body.summary, risk: 'destructive', status: 'PENDING', error: null } }] },
      },
    });
    const before = await http().get(`/assistant/sessions/${created.body.id}`).set('x-client-key', web()).expect(200);
    expect(before.body.messages[0].data.blocks[0].data.status).toBe('PENDING');
    await confirm(p.body.id).expect(200);
    const after = await http().get(`/assistant/sessions/${created.body.id}`).set('x-client-key', web()).expect(200);
    expect(after.body.messages[0].data.blocks[0].data.status).toBe('CONFIRMED');
    // La conversación sin bloques no cambia.
    const plain = await http().post('/assistant/sessions').set('x-client-key', web()).send({}).expect(201);
    await http().get(`/assistant/sessions/${plain.body.id}`).set('x-client-key', web()).expect(200);
    await prisma.assistantSession.deleteMany({ where: { id: { in: [created.body.id, plain.body.id] } } });
  });

  it('lista y consulta propuestas con filtro por estado', async () => {
    const pending = await http().get('/assistant/proposals?status=PENDING').set('x-client-key', web()).expect(200);
    expect(pending.body.length).toBeGreaterThan(0);
    for (const item of pending.body) expect(item.status).toBe('PENDING');
    const one = await http().get(`/assistant/proposals/${pending.body[0].id}`).set('x-client-key', web()).expect(200);
    expect(one.body.id).toBe(pending.body[0].id);
    await http().get('/assistant/proposals?status=NOPE').set('x-client-key', web()).expect(400);
    await http().get('/assistant/proposals/00000000-0000-4000-8000-000000000000').set('x-client-key', web()).expect(404);
  });
});
