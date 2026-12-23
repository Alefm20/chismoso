import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MAIL_SENDER, type MailSendInput } from '../src/modules/communications/mail-sender.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// B2 · S10 (seguridad). La aprobación se liga a la DIRECCIÓN aprobada, no solo al id del canal:
// cambiar ContactChannel.value después de aprobar bloquea el envío sin gastar la aprobación.
describe('Approval bound to the recipient address (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sent: MailSendInput[] = [];
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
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
  });

  afterAll(async () => {
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await app.close();
  });

  let channelId: string;
  let companyId: string;
  let opportunityId: string;
  const draftFor = async (body: string) =>
    (await http().post('/drafts').set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId: channelId, subject: 'Hola', body }).expect(201)).body.id as string;
  const approve = (id: string) => http().post('/approvals').set('x-client-key', webKey()).send({ draftId: id, channel: 'DASHBOARD' });
  const send = (id: string) => http().post(`/communications/send/${id}`).set('x-client-key', webKey());
  const verify = (to: string, id: string) =>
    prisma.outreachDraft.findUniqueOrThrow({ where: { id } }).then((d) =>
      http().post('/approvals/verify').set('x-client-key', process.env.PLUGIN_CLIENT_KEY as string).send({ to, subject: d.subject, body: d.body, consume: false }));

  it('sets up a company with an email channel', async () => {
    const company = await http().post('/companies').set('x-client-key', webKey()).send({ name: 'Addr Co', domain: 'addr-co.example' }).expect(201);
    companyId = company.body.id;
    const source = await http().post('/sources').set('x-client-key', webKey()).send({ name: 'Addr Source', path: 'PORTAL', access: 'API' }).expect(201);
    opportunityId = (await http().post('/opportunities').set('x-client-key', webKey())
      .send({ sourceId: source.body.id, company: { name: 'Addr Co', domain: 'addr-co.example' }, title: 'Ingeniero', originalUrl: 'https://addr-co.example/jobs/1' }).expect(201)).body.id;
    channelId = (await http().post(`/companies/${companyId}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: 'rrhh@addr-co.example' }).expect(201)).body.id;
  });

  it('stores the normalized approved address on the approval', async () => {
    const id = await draftFor('Hola, me interesa.');
    const approval = await approve(id).expect(201);
    expect(approval.body.approvedAddress).toBe('rrhh@addr-co.example');
    await prisma.outreachApproval.deleteMany({ where: { draftId: id } });
    await prisma.outreachDraft.delete({ where: { id } });
  });

  it('blocks with recipient_changed when the channel address changes after approval, without spending it', async () => {
    const id = await draftFor('Hola, segundo mensaje.');
    await approve(id).expect(201);
    await prisma.contactChannel.update({ where: { id: channelId }, data: { value: 'otra@addr-co.example' } });
    const res = await send(id).expect(403);
    expect(res.body).toMatchObject({ reason: 'recipient_changed' });
    expect(sent).toHaveLength(0);
    expect(await prisma.outreachApproval.count({ where: { draftId: id, usedAt: null } })).toBe(1);
    // El verificador del MCP tampoco autoriza la dirección nueva con esa aprobación.
    expect((await verify('otra@addr-co.example', id)).body).toMatchObject({ allowed: false });
    // Volver a la dirección original la deja válida otra vez (la aprobación no se gastó).
    await prisma.contactChannel.update({ where: { id: channelId }, data: { value: 'rrhh@addr-co.example' } });
    await send(id).expect(201);
    expect(sent).toHaveLength(1);
    expect(sent[0].recipientChannelId).toBe(channelId);
  });

  it('treats an approval without a stored address as not valid for sending', async () => {
    const id = await draftFor('Hola, tercer mensaje.');
    const approval = await approve(id).expect(201);
    await prisma.outreachApproval.update({ where: { id: approval.body.id }, data: { approvedAddress: null } });
    const res = await send(id).expect(403);
    expect(res.body).toMatchObject({ reason: 'approval_outdated' });
    expect(sent).toHaveLength(1);
    expect(await prisma.outreachApproval.count({ where: { draftId: id, usedAt: null } })).toBe(1);
  });
});
