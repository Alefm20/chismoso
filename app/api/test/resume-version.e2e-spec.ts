import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { extractPdfText } from '../src/modules/profile/pdf-text.js';
import { pdfWithText } from './helpers/minimal-pdf.js';

// Versión del CV: el agente elige del maestro, la persona ve el PDF y las
// diferencias y decide. Usa el Chrome instalado en la máquina.
describe('Versión nueva del CV (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storageDir: string;
  let originalId: string;
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const plugin = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  async function cleanup() {
    await prisma.auditEvent.deleteMany({ where: { entityType: { in: ['ActionProposal', 'ResumeDocument', 'ResumeMaster'] } } });
    await prisma.actionProposal.deleteMany();
    await prisma.resumeMaster.deleteMany();
    await prisma.resumeBrief.deleteMany();
    await prisma.professionalFact.deleteMany();
    await prisma.resumeDocument.deleteMany();
    await prisma.jobPreference.deleteMany();
    await prisma.candidateProfile.deleteMany();
  }

  const propose = (tool: string, params: object) =>
    http().post('/assistant/proposals').set('x-client-key', plugin()).send({ tool, params });
  const saveDraft = (content: object, key = plugin()) => http().put('/profile/resume-draft').set('x-client-key', key).send({ content });
  const confirm = (id: string, key = web()) => http().post(`/assistant/proposals/${id}/confirm`).set('x-client-key', key);
  const read = (path: string, key = web()) => http().get(path).set('x-client-key', key);
  const versions = async () => (await read('/profile/resume').expect(200)).body;
  const plan = {
    template: 'mi-diseno',
    approach: 'Backend',
    reason: 'La oferta pide APIs',
    prioritized: ['APIs'],
    keywords: ['NestJS'],
    unsupported: ['Kubernetes'],
  };
  const masterContent = {
    header: { name: 'Ana Forcelledo', title: 'Desarrolladora backend', email: 'ana@mail.com' },
    sections: [
      { type: 'text', title: 'Perfil', paragraphs: ['Desarrolladora de APIs.'] },
      { type: 'entries', title: 'Experiencia', entries: [{ title: 'Backend', entity: 'Acme', period: '2022 - 2025', bullets: ['APIs con NestJS'] }] },
      { type: 'list', title: 'Idiomas', placement: 'sidebar', items: ['Italiano nativo'] },
    ],
  };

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
      .attach('file', pdfWithText('Ana Forcelledo\nana@mail.com'), { filename: 'cv.pdf', contentType: 'application/pdf' })
      .expect(201);
    originalId = up.body.id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    rmSync(storageDir, { recursive: true, force: true });
  });

  const completeBrief = () =>
    http()
      .put('/profile/resume-brief')
      .set('x-client-key', plugin())
      .send({
        purpose: 'JOB',
        target: 'Backend en Acme',
        sections: Object.fromEntries(
          ['contact', 'profile', 'experience', 'education', 'hardSkills', 'softSkills', 'projects', 'languages', 'certifications'].map((k) => [k, { status: 'done' }]),
        ),
      })
      .expect(200);

  it('no genera mientras la ficha tenga apartados pendientes', async () => {
    const res = await propose('resume_version', { focus: 'backend', plan }).expect(400);
    expect(res.body.message).toMatch(/Pending: purpose, target, contact/);
    expect((await completeBrief()).body).toMatchObject({ ready: true, pending: [] });
  });

  it('sin borrador lo explica con un 400', async () => {
    const res = await propose('resume_version', { focus: 'backend', plan }).expect(400);
    expect(res.body.message).toContain('save_resume_draft');
  });

  it('compone desde el maestro, enseña diferencias, caduca la anterior y guarda el PDF visto', async () => {
    await saveDraft(masterContent).expect(200);
    const master = (await read('/profile/resume-draft').expect(200)).body;
    const [profile, work] = master.content.sections;

    const first = await propose('resume_version', { focus: 'backend', plan }).expect(201);
    const proposal = await propose('resume_version', {
      focus: 'backend',
      title: 'Ingeniera de APIs',
      sections: [{ id: work.id }, { id: profile.id }],
      rewrite: { sectionId: profile.id, paragraphs: ['APIs de pagos con Stripe.'] },
      plan,
    }).expect(201);
    // Solo queda pendiente la última.
    expect((await read(`/assistant/proposals/${first.body.id}`).expect(200)).body.status).toBe('EXPIRED');
    await confirm(first.body.id).expect(409);

    // El agente recibe diferencias y avisos, como dato.
    expect(proposal.body.review.note).toMatch(/DATO/);
    expect(proposal.body.review.removed).toEqual([{ section: 'Idiomas', text: 'Sección completa' }]);
    expect(proposal.body.review.warnings).toContain('Stripe');
    expect(proposal.body.review.pages).toBe(1);
    expect(await versions()).toHaveLength(1);

    // El PDF lleva la foto: solo la persona.
    await read(`/assistant/proposals/${proposal.body.id}/preview`, plugin()).expect(403);
    const preview = await read(`/assistant/proposals/${proposal.body.id}/preview`).expect(200);
    const text = (await extractPdfText(preview.body)).pages.join(' ');
    expect(text).toContain('NestJS');
    expect(text).toContain('Stripe');
    expect(text).not.toContain('Italiano');

    const review = (await read(`/assistant/proposals/${proposal.body.id}/version`).expect(200)).body;
    expect(review).toMatchObject({ pages: 1, plan, differences: { rewritten: [{ section: 'Cargo' }, { section: 'Perfil' }] } });
    expect(review.warnings).toContain('Stripe');

    await confirm(proposal.body.id, plugin()).expect(403);
    expect((await confirm(proposal.body.id).expect(200)).body.status).toBe('CONFIRMED');

    const [latest, original] = await versions();
    expect(latest).toMatchObject({ version: 2, source: 'GENERATED', basedOnId: originalId, template: 'mi-diseno', plan });
    expect(latest.content.header.title).toBe('Ingeniera de APIs');
    expect(latest.differences.removed).toHaveLength(1);
    expect(original).toMatchObject({ id: originalId, version: 1, source: 'UPLOADED' });
    expect((await read('/profile/resume-draft').expect(200)).body).toEqual(master);
    await read(`/profile/resume/${latest.id}/file`, plugin()).expect(403);
    const file = await read(`/profile/resume/${latest.id}/file`).expect(200);
    expect(Buffer.compare(file.body, preview.body)).toBe(0);
    // La revisión sigue disponible después de decidir.
    await read(`/assistant/proposals/${proposal.body.id}/version`).expect(200);

    const audit = await prisma.auditEvent.findFirst({ where: { action: 'resume.generated', entityId: latest.id } });
    expect(audit?.actorType).toBe('PERSON');
  }, 90_000);

  it('guardar el borrador no pide confirmación, devuelve las diferencias y caduca las versiones pendientes', async () => {
    const version = await propose('resume_version', { focus: 'anterior', plan }).expect(201);
    const saved = await saveDraft({ ...masterContent, sections: [{ type: 'list', title: 'Capacidades', items: ['Inventado'] }] }).expect(200);
    expect(saved.body.review).toMatchObject({ added: expect.arrayContaining(['Inventado']), truncated: false });
    expect(saved.body.content.sections[0].id).toEqual(expect.any(String));
    expect((await read(`/assistant/proposals/${version.body.id}`).expect(200)).body.status).toBe('EXPIRED');
    expect(await prisma.resumeMaster.count()).toBe(1);
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'resume.draft.saved' }, orderBy: { occurredAt: 'desc' } });
    expect(audit?.actorType).toBe('AGENT');
    await saveDraft({ ...masterContent, header: { ...masterContent.header, email: 'otra@mail.com' } }).expect(400);
    await saveDraft(masterContent).expect(200);
  }, 60_000);

  it('una propuesta del formato anterior falla con un mensaje claro y no rompe la lectura', async () => {
    const created = await propose('resume_version', { focus: 'vieja', plan }).expect(201);
    const old = { content: { header: masterContent.header }, focus: 'vieja' };
    const { proposalHash } = await import('../src/modules/assistant/proposals/proposals.service.js');
    await prisma.actionProposal.update({
      where: { id: created.body.id },
      data: { params: old, hash: proposalHash('resume_version', old), result: { previewHash: 'x', basedOnId: null } },
    });
    await read(`/assistant/proposals/${created.body.id}/version`).expect(404);
    const done = await confirm(created.body.id).expect(200);
    expect(done.body).toMatchObject({ status: 'FAILED', error: expect.stringContaining('older format') });
  }, 60_000);
});
