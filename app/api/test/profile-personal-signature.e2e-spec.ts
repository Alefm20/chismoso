import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MAIL_SENDER, type MailSendInput } from '../src/modules/communications/mail-sender.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// S2 · AC5/AC6 de punta a punta: la firma sale de los Datos personales (sin CV maestro) y
// cambiarlos tras aprobar bloquea el envío (content_changed); sin cambios, sale.
describe('Datos personales en la firma del envío (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storageDir: string;
  const sent: MailSendInput[] = [];
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const PDF = Buffer.from('%PDF-1.4 cv e2e s2 firma');
  const PERSONAL = { fullName: 'Ana Personal', headline: 'Staff Engineer', email: 'ana@personal.example', phone: '+34 611 111 111' };

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'fw-s2-sig-'));
    process.env.RESUME_STORAGE_DIR = storageDir;
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER)
      .useValue({
        requiresAccount: false,
        send: (input: MailSendInput) => {
          sent.push(input);
          return Promise.resolve({ providerMessageId: `gm-${sent.length}` });
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.resumeMaster.deleteMany(); // sin CV: la firma solo puede salir de los datos personales
  });

  afterAll(async () => {
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.submissionAttempt.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.applicationArtifact.deleteMany();
    await prisma.application.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await prisma.personalProfile.deleteMany();
    await app.close();
    delete process.env.RESUME_STORAGE_DIR;
    await rm(storageDir, { recursive: true, force: true });
  });

  let opportunityId: string;
  let channelId: string;
  let artifactId: string;

  const putPersonal = (data: Record<string, unknown>) => http().put('/profile/personal').set('x-client-key', webKey()).send(data).expect(200);
  const approvedDraft = async () => {
    const draft = await http().post('/drafts').set('x-client-key', webKey()).send({
      targetType: 'JOB_OPPORTUNITY',
      jobOpportunityId: opportunityId,
      recipientChannelId: channelId,
      subject: 'Candidatura Ingeniero Backend',
      body: 'Hola,\n\nMe interesa el puesto.',
      templateKey: 'tech',
      attachments: [`artifact:${artifactId}`],
    }).expect(201);
    await http().post('/approvals').set('x-client-key', webKey()).send({ draftId: draft.body.id, channel: 'DASHBOARD' }).expect(201);
    return draft.body.id as string;
  };
  const send = (id: string) => http().post(`/communications/send/${id}`).set('x-client-key', webKey());

  it('monta oferta, candidatura, CV adjunto e intento EMAIL, con Datos personales guardados', async () => {
    await putPersonal(PERSONAL);
    const company = await http().post('/companies').set('x-client-key', webKey()).send({ name: 'Sig Co', domain: 'sig-co.example' }).expect(201);
    channelId = (await http().post(`/companies/${company.body.id}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: 'rrhh@sig-co.example' }).expect(201)).body.id;
    const source = await http().post('/sources').set('x-client-key', webKey()).send({ name: 'Sig Source', path: 'PORTAL', access: 'API' }).expect(201);
    opportunityId = (await http().post('/opportunities').set('x-client-key', webKey())
      .send({ sourceId: source.body.id, company: { name: 'Sig Co', domain: 'sig-co.example' }, title: 'Ingeniero Backend', originalUrl: 'https://sig-co.example/jobs/1' }).expect(201)).body.id;
    const applicationId = (await http().post('/applications').set('x-client-key', webKey()).send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId }).expect(201)).body.id;
    artifactId = (await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'CV_PDF', contentBase64: PDF.toString('base64'), filename: 'cv.pdf' }).expect(201)).body.id;
    await http().post(`/applications/${applicationId}/attempts`).set('x-client-key', webKey()).send({ channel: 'EMAIL' }).expect(201);
  });

  it('AC6: cambiar los Datos personales tras aprobar bloquea el envío con content_changed y no sale nada', async () => {
    const draftId = await approvedDraft();
    await putPersonal({ ...PERSONAL, phone: '+34 622 222 222' });
    expect((await send(draftId).expect(403)).body.reason).toBe('content_changed');
    expect(sent).toHaveLength(0);
    await putPersonal(PERSONAL); // restaurado para el caso control
  });

  it('control: sin cambiar los datos, sale una vez firmado con los Datos personales', async () => {
    const draftId = await approvedDraft();
    await send(draftId).expect(201);
    expect(sent).toHaveLength(1);
    const html = sent[0].html ?? '';
    expect(html).toContain('Ana Personal');
    expect(html).toContain('+34 611 111 111');
  });
});
