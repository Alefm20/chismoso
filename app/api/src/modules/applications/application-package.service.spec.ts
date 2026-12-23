import { ConflictException, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PrismaService } from '../../core/prisma/prisma.service.js';
import type { AuditService } from '../../core/audit/audit.service.js';
import type { ResumeStorageService } from '../profile/resume-storage.service.js';
import { ApplicationPackageService } from './application-package.service.js';

const p2002 = () => Object.assign(new Error('unique'), { code: 'P2002' });

function setup() {
  const artifacts: Record<string, unknown>[] = [];
  const attempts: Record<string, unknown>[] = [];
  let dupOnce = false;
  const prisma = {
    application: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === 'a1' ? { id: 'a1' } : null)) },
    applicationArtifact: {
      findMany: vi.fn(async () => artifacts),
      findFirst: vi.fn(async () => artifacts.at(-1) ?? null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (dupOnce) {
          dupOnce = false;
          throw p2002();
        }
        const row = { id: `x${artifacts.length}`, ...data };
        artifacts.push(row);
        return row;
      }),
    },
    submissionAttempt: {
      findMany: vi.fn(async () => attempts),
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => attempts.find((a) => a.id === where.id) ?? null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `t${attempts.length}`, status: 'PREPARED', ...data };
        attempts.push(row);
        return row;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; status?: string }; data: Record<string, unknown> }) => {
        const row = attempts.find((a) => a.id === where.id && (where.status === undefined || a.status === where.status));
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
  };
  const audit = { record: vi.fn(async () => undefined) };
  const files = new Map<string, Buffer>();
  const storage = {
    save: vi.fn(async (buf: Buffer, format: string) => {
      const hash = createHash('sha256').update(buf).digest('hex');
      files.set(`${hash}.${format}`, buf);
      return { relativePath: `${hash}.${format}`, hash };
    }),
    read: vi.fn(async (key: string) => files.get(key) as Buffer),
  };
  const svc = new ApplicationPackageService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    storage as unknown as ResumeStorageService,
  );
  return { svc, storage, files, prisma, audit, artifacts, attempts, dupOnce: () => (dupOnce = true) };
}

describe('ApplicationPackageService artifacts', () => {
  it('calcula el sha256 en servidor y autoincrementa la versión por tipo', async () => {
    const { svc, audit } = setup();
    const a = await svc.createArtifact('a1', { kind: 'COVER_LETTER_TEXT', content: 'Hola' }, 'plugin');
    expect(a).toMatchObject({ version: 1, sha256: createHash('sha256').update('Hola').digest('hex') });
    const b = await svc.createArtifact('a1', { kind: 'COVER_LETTER_TEXT', content: 'Hola 2' }, 'web');
    expect(b.version).toBe(2);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'application.artifact_created', actorType: 'AGENT', entityId: 'a1' }),
    );
  });

  it('guarda los bytes, genera la storageKey en servidor y hashea lo guardado', async () => {
    const { svc, storage } = setup();
    const bytes = Buffer.from('%PDF-1.4 hola');
    const a = await svc.createArtifact('a1', { kind: 'CV_PDF', contentBase64: bytes.toString('base64'), filename: 'cv.pdf' }, 'web');
    const hash = createHash('sha256').update(bytes).digest('hex');
    expect(a.sha256).toBe(hash);
    expect(a.storageKey).toBe(`${hash}.pdf`);
    expect(a.content).toBeUndefined();
    expect(storage.save).toHaveBeenCalledWith(bytes, 'pdf');
  });

  it('readArtifactBytes devuelve los bytes y verifica el sha256', async () => {
    const t = setup();
    const bytes = Buffer.from('%PDF-1.4 hola');
    await t.svc.createArtifact('a1', { kind: 'CV_PDF', contentBase64: bytes.toString('base64') }, 'web');
    (t.prisma.applicationArtifact as unknown as { findFirst: unknown }).findFirst = vi.fn(async () => t.artifacts[0]);
    const out = await t.svc.readArtifactBytes('a1', 'x0');
    expect(out.bytes.equals(bytes)).toBe(true);
    // Corrupción en disco: el hash ya no casa.
    t.files.set((t.artifacts[0] as { storageKey: string }).storageKey, Buffer.from('otra cosa'));
    await expect(t.svc.readArtifactBytes('a1', 'x0')).rejects.toThrow(/sha256/);
  });

  it('reintenta si otra petición ganó la versión (P2002)', async () => {
    const t = setup();
    t.dupOnce();
    const a = await t.svc.createArtifact('a1', { kind: 'COMMON_ANSWERS', content: 'x' }, 'web');
    expect(a.version).toBe(1);
    expect(t.prisma.applicationArtifact.create).toHaveBeenCalledTimes(2);
  });

  it('404 si la candidatura no existe', async () => {
    const { svc } = setup();
    await expect(svc.listArtifacts('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ApplicationPackageService attempts', () => {
  it('crea intentos PREPARED y audita', async () => {
    const { svc, audit } = setup();
    const t = await svc.createAttempt('a1', { channel: 'FORM' }, 'web');
    expect(t).toMatchObject({ channel: 'FORM', status: 'PREPARED' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'application.attempt_created' }));
  });

  it('el intento no admite evidencia de envío desde el cliente; recordSent la fija internamente', async () => {
    const { svc } = setup();
    const { createAttemptSchema } = await import('./applications.schemas.js');
    expect(createAttemptSchema.safeParse({ channel: 'EMAIL', gmailMessageId: 'x' }).success).toBe(false);
    expect(createAttemptSchema.safeParse({ channel: 'EMAIL', evidence: {} }).success).toBe(false);
    await svc.createAttempt('a1', { channel: 'EMAIL' }, 'web');
    await expect(svc.recordSent('a1', 't0', { gmailMessageId: 'gm-9' })).resolves.toMatchObject({
      status: 'SENT',
      gmailMessageId: 'gm-9',
    });
  });

  it('markPresented solo la persona: plugin recibe 403', async () => {
    const { svc } = setup();
    await svc.createAttempt('a1', { channel: 'FORM' }, 'web');
    await expect(svc.markPresented('a1', 't0', {}, 'plugin')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('FORM: sin confirmación ATS queda PRESENTED_UNVERIFIED; con ella, PRESENTED', async () => {
    const { svc } = setup();
    await svc.createAttempt('a1', { channel: 'FORM' }, 'web');
    await expect(svc.markPresented('a1', 't0', {}, 'web')).resolves.toMatchObject({ status: 'PRESENTED_UNVERIFIED' });
    await expect(svc.markPresented('a1', 't0', { atsConfirmationMessageId: 'm-1' }, 'web')).resolves.toMatchObject({
      status: 'PRESENTED',
      atsConfirmationMessageId: 'm-1',
    });
  });

  it('repetir PRESENTED_UNVERIFIED no pisa la evidencia; una carrera (count 0) da 409', async () => {
    const t = setup();
    await t.svc.createAttempt('a1', { channel: 'FORM' }, 'web');
    await t.svc.markPresented('a1', 't0', { evidence: { nota: 'primera' } }, 'web');
    await t.svc.markPresented('a1', 't0', { evidence: { nota: 'segunda' } }, 'web');
    expect((t.attempts[0] as { evidence: unknown }).evidence).toEqual({ nota: 'primera' });
    t.prisma.submissionAttempt.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(t.svc.markPresented('a1', 't0', {}, 'web')).rejects.toBeInstanceOf(ConflictException);
  });

  it('un intento EMAIL no se marca como presentado a mano', async () => {
    const { svc } = setup();
    await svc.createAttempt('a1', { channel: 'EMAIL' }, 'web');
    await expect(svc.markPresented('a1', 't0', {}, 'web')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ApplicationsService unicidad', () => {
  it('crear una segunda candidatura para la misma oferta es 409', async () => {
    const { ApplicationsService } = await import('./applications.service.js');
    const prisma = { application: { create: vi.fn(async () => { throw p2002(); }) } };
    const svc = new ApplicationsService(prisma as unknown as PrismaService, { record: vi.fn() } as unknown as AuditService);
    await expect(
      svc.create({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: '7b2f0f0e-0000-4000-8000-000000000000' }, 'web'),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
