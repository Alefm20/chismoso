import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Perfil: lo que el agente (clave del plugin) puede y no puede hacer.
// REQ-003/RULE-004: confirmar, corregir, rechazar y borrar es de la persona.
describe('Profile · agente frente a persona (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storageDir: string;
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const plugin = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  async function cleanup() {
    await prisma.auditEvent.deleteMany({ where: { entityType: { in: ['ResumeDocument', 'ProfessionalFact', 'JobPreference'] } } });
    await prisma.candidateSkill.deleteMany();
    await prisma.professionalFact.deleteMany();
    await prisma.jobPreference.deleteMany();
    await prisma.resumeDocument.deleteMany();
    await prisma.candidateProfile.deleteMany();
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    // Los CV de prueba no van al directorio real de la persona.
    storageDir = mkdtempSync(join(tmpdir(), 'findwork-resumes-'));
    process.env.RESUME_STORAGE_DIR = storageDir;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    rmSync(storageDir, { recursive: true, force: true });
    delete process.env.RESUME_STORAGE_DIR;
  });

  let resumeId: string;
  let factId: string;

  it('el agente no puede subir un CV; la persona sí (y queda como PERSON)', async () => {
    await http()
      .post('/profile/resume')
      .set('x-client-key', plugin())
      .attach('file', Buffer.from('%PDF-1.4 x'), { filename: 'cv.pdf', contentType: 'application/pdf' })
      .expect(403);
    const res = await http()
      .post('/profile/resume')
      .set('x-client-key', web())
      .attach('file', Buffer.from('%PDF-1.4 x'), { filename: 'cv.pdf', contentType: 'application/pdf' })
      .expect(201);
    resumeId = res.body.id;
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'resume.uploaded', entityId: resumeId } });
    expect(audit?.actorType).toBe('PERSON');
  });

  it('el agente puede leer CV y hechos', async () => {
    await http().get('/profile/resume').set('x-client-key', plugin()).expect(200);
    await http().get('/profile/facts').set('x-client-key', plugin()).expect(200);
  });

  it('el agente crea hechos solo pendientes de revisión y auditados como AGENT', async () => {
    const res = await http()
      .post('/profile/facts')
      .set('x-client-key', plugin())
      .send({ kind: 'TECHNOLOGY', content: 'NestJS', origin: 'EXTRACTED_AI', documentId: resumeId, sourceQuote: 'NestJS' })
      .expect(201);
    factId = res.body.id;
    expect(res.body.status).toBe('PENDING_REVIEW');
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'fact.created', entityId: factId } });
    expect(audit?.actorType).toBe('AGENT');
  });

  it('el agente no puede atribuirse orígenes humanos (CORRECTED_USER, ORIGINAL_CV)', async () => {
    for (const origin of ['CORRECTED_USER', 'ORIGINAL_CV']) {
      await http().post('/profile/facts').set('x-client-key', plugin()).send({ kind: 'SKILL', content: 'x', origin }).expect(403);
    }
    await http().post('/profile/facts').set('x-client-key', plugin()).send({ kind: 'SKILL', content: 'x', origin: 'INFERRED_AGENT' }).expect(201);
  });

  it('el agente no puede confirmar, corregir, rechazar ni borrar hechos; la persona sí', async () => {
    for (const body of [{ decision: 'CONFIRM' }, { decision: 'CORRECT', content: 'otro' }, { decision: 'REJECT' }]) {
      await http().patch(`/profile/facts/${factId}`).set('x-client-key', plugin()).send(body).expect(403);
    }
    await http().delete(`/profile/facts/${factId}`).set('x-client-key', plugin()).expect(403);
    // Sigue pendiente e intacto.
    const still = await prisma.professionalFact.findUnique({ where: { id: factId } });
    expect(still?.status).toBe('PENDING_REVIEW');

    await http().patch(`/profile/facts/${factId}`).set('x-client-key', web()).send({ decision: 'CONFIRM' }).expect(200);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'fact.confirm', entityId: factId } });
    expect(audit?.actorType).toBe('PERSON');
  });

  it('el agente no puede confirmar campos de preferencias, pero sí editarlos', async () => {
    await http()
      .patch('/profile/preferences')
      .set('x-client-key', plugin())
      .send({ data: { modality: 'REMOTE' }, confirmFields: ['modality'] })
      .expect(403);
    const res = await http()
      .patch('/profile/preferences')
      .set('x-client-key', plugin())
      .send({ data: { modality: 'REMOTE', positions: ['Backend'] } })
      .expect(200);
    expect(res.body.confirmedFields).toEqual([]);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'preferences.updated' }, orderBy: { occurredAt: 'desc' } });
    expect(audit?.actorType).toBe('AGENT');
  });

  it('si el agente cambia un campo que la persona había confirmado, deja de estar confirmado', async () => {
    await http()
      .patch('/profile/preferences')
      .set('x-client-key', web())
      .send({ data: { modality: 'REMOTE', seniority: 'SENIOR' }, confirmFields: ['modality', 'seniority'] })
      .expect(200);
    // Mismo valor: se conserva. Valor distinto: pierde la confirmación.
    const res = await http()
      .patch('/profile/preferences')
      .set('x-client-key', plugin())
      .send({ data: { modality: 'REMOTE', seniority: 'MID' } })
      .expect(200);
    expect([...res.body.confirmedFields].sort((a: string, b: string) => a.localeCompare(b))).toEqual(['modality']);
    // La persona editando conserva sus confirmaciones.
    const byPerson = await http()
      .patch('/profile/preferences')
      .set('x-client-key', web())
      .send({ data: { modality: 'HYBRID' } })
      .expect(200);
    expect(byPerson.body.confirmedFields).toContain('modality');
  });

  it('el agente no puede borrar el CV; la persona sí', async () => {
    await http().delete(`/profile/resume/${resumeId}`).set('x-client-key', plugin()).expect(403);
    expect(await prisma.resumeDocument.count({ where: { id: resumeId } })).toBe(1);
    await http().delete(`/profile/resume/${resumeId}`).set('x-client-key', web()).expect(200);
  });

  it('el agente puede añadir tecnologías y cambiar el stack (auditado como AGENT)', async () => {
    const tech = await http().post('/profile/technologies').set('x-client-key', plugin()).send({ category: 'BACKEND', name: 'ZzTestTech' }).expect(201);
    await http().put('/profile/skills').set('x-client-key', plugin()).send({ technologyIds: [tech.body.id] }).expect(200);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'skills.updated' }, orderBy: { occurredAt: 'desc' } });
    expect(audit?.actorType).toBe('AGENT');
    await prisma.candidateSkill.deleteMany();
    await prisma.technology.deleteMany({ where: { name: 'ZzTestTech' } });
  });
});
