import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MailContactsService } from '../src/modules/communications/mail-contacts.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028). DEC-048: solo hay hilo para
// direcciones que son ContactChannel EMAIL o del dominio de una Company.
describe('MailContactsService (e2e)', () => {
  let prisma: PrismaService;
  let service: MailContactsService;
  const savedEnv = { ...process.env };
  let companyId: string;
  let channelId: string;

  const cleanup = async () => {
    await prisma.mailMessage.deleteMany();
    await prisma.mailContact.deleteMany();
    await prisma.contactChannel.deleteMany({ where: { company: { domain: 'acme-mail.test' } } });
    await prisma.company.deleteMany({ where: { domain: { in: ['acme-mail.test', 'gmail.com'] } } });
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot()],
      providers: [PrismaService, MailContactsService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(MailContactsService);
    await cleanup();
    const company = await prisma.company.create({
      data: { name: 'Acme Mail', domain: 'acme-mail.test' },
    });
    companyId = company.id;
    const channel = await prisma.contactChannel.create({
      data: { companyId, type: 'EMAIL', value: '  Jobs@Acme-Mail.test ' },
    });
    channelId = channel.id;
    await prisma.contactChannel.create({
      data: { companyId, type: 'OTHER', value: 'https://acme-mail.test/contact' },
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
    process.env = savedEnv;
  });

  it('backfills MailContacts from EMAIL channels idempotently', async () => {
    const first = await service.syncFromContactChannels();
    const second = await service.syncFromContactChannels();
    expect(first).toBeGreaterThanOrEqual(1);
    expect(second).toBe(0);
    const contacts = await prisma.mailContact.findMany({ where: { companyId } });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({
      email: 'jobs@acme-mail.test',
      contactChannelId: channelId,
      unreadCount: 0,
    });
  });

  it('resolves an exact address, normalizing case and spaces', async () => {
    const contact = await service.resolveContactForAddress(' JOBS@acme-mail.TEST');
    expect(contact).toMatchObject({ email: 'jobs@acme-mail.test', contactChannelId: channelId });
  });

  it('creates a contact for an unknown address on a company domain', async () => {
    const contact = await service.resolveContactForAddress('Ana.Lopez@ACME-mail.test');
    expect(contact).toMatchObject({
      email: 'ana.lopez@acme-mail.test',
      companyId,
      contactChannelId: null,
    });
    const again = await service.resolveContactForAddress('ana.lopez@acme-mail.test');
    expect(again?.id).toBe(contact?.id);
  });

  it('links a ContactChannel EMAIL created after the backfill', async () => {
    const late = await prisma.contactChannel.create({
      data: { companyId, type: 'EMAIL', value: 'rrhh@acme-mail.test' },
    });
    const contact = await service.resolveContactForAddress('RRHH@acme-mail.test');
    expect(contact).toMatchObject({ contactChannelId: late.id, companyId });
  });

  it('returns null for a public mail provider even if a company has that domain', async () => {
    await prisma.company.create({ data: { name: 'Bad Domain Co', domain: 'gmail.com' } });
    expect(await service.resolveContactForAddress('Someone@Gmail.com')).toBeNull();
    expect(await prisma.mailContact.count({ where: { email: 'someone@gmail.com' } })).toBe(0);
  });

  it('matches a ContactChannel EMAIL stored with surrounding spaces and caps', async () => {
    const ch = await prisma.contactChannel.create({
      data: { companyId, type: 'EMAIL', value: '  Talento@Acme-Mail.test  ' },
    });
    const contact = await service.resolveContactForAddress('talento@acme-mail.test');
    expect(contact).toMatchObject({ contactChannelId: ch.id });
  });

  it('returns null for an address with no channel nor company domain', async () => {
    expect(await service.resolveContactForAddress('someone@unknown-domain.test')).toBeNull();
    expect(await service.resolveContactForAddress('not-an-email')).toBeNull();
    expect(
      await prisma.mailContact.count({ where: { email: 'someone@unknown-domain.test' } }),
    ).toBe(0);
  });
});
