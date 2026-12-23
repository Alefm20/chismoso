import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ApplicationEmailService } from './application-email.service.js';

const OFFER = { id: 'o1', companyId: 'c1', title: 'Ingeniero de software', company: { id: 'c1', name: 'Acme' } };
const EMAIL_CHANNEL = { id: 'ch1', type: 'EMAIL', value: 'rrhh@acme.test' };

function setup(opts: { channels?: unknown[]; cv?: unknown; draft?: unknown; master?: unknown } = {}) {
  const prisma = {
    jobOpportunity: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === 'o1' ? OFFER : null)) },
    contactChannel: { findMany: vi.fn(async ({ where }: { where: { type: string } }) => ((opts.channels ?? [EMAIL_CHANNEL]) as { type: string }[]).filter((c) => c.type === where.type)) },
    application: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; jobOpportunityId?: string } }) =>
        where.id === 'a1' || where.jobOpportunityId === 'o1' ? { id: 'a1', targetType: 'JOB_OPPORTUNITY', jobOpportunityId: 'o1' } : null,
      ),
    },
    submissionAttempt: { findFirst: vi.fn(async () => null), updateMany: vi.fn(async () => ({ count: 0 })) },
    applicationArtifact: { findFirst: vi.fn(async () => opts.cv ?? null) },
    outreachDraft: { findFirst: vi.fn(async () => opts.draft ?? null), findUnique: vi.fn(async () => null) },
    communicationEvent: { findFirst: vi.fn(async () => null) },
    outreachApproval: { findFirst: vi.fn(async () => null) },
  };
  const applications = { create: vi.fn(async () => ({ id: 'a1' })) };
  const packages = {
    createAttempt: vi.fn(async () => ({ id: 't1', channel: 'EMAIL', status: 'PREPARED' })),
    createArtifact: vi.fn(async () => ({ id: 'art1', kind: 'CV_PDF', version: 1, sha256: 'h' })),
  };
  const drafts = {
    create: vi.fn(async (i: Record<string, unknown>) => ({ id: 'd1', ...i, recipientChannelId: 'ch1', version: 1 })),
    revise: vi.fn(async (id: string, i: Record<string, unknown>) => ({ id: 'd2', ...i })),
    get: vi.fn(async (id: string) => ({ id })),
  };
  const snapshots = {
    build: vi.fn(async () => ({
      approvalHash: 'ah',
      mail: { body: 'texto', html: '<html>x</html>', attachments: [] },
      approvedAttachments: [{ artifactId: 'art1', sha256: 'h', filename: 'CV_A.pdf' }],
    })),
  };
  const profile = { getResumeMaster: vi.fn(async () => (opts.master === undefined ? { content: { header: { name: 'Ana' } } } : opts.master)) };
  const resumes = {
    previewVersion: vi.fn(async () => ({ previewHash: 'ph', pages: 1 })),
    readPreview: vi.fn(async () => Buffer.from('%PDF-1.4 x')),
  };
  const svc = new ApplicationEmailService(prisma as never, applications as never, packages as never, drafts as never, snapshots as never, profile as never, resumes as never);
  return { svc, prisma, applications, packages, drafts, snapshots, resumes };
}

describe('ApplicationEmailService.prepare', () => {
  it('crea la candidatura y un intento EMAIL cuando la empresa tiene correo de contacto', async () => {
    const h = setup({});
    h.prisma.application.findUnique.mockResolvedValueOnce(null as never);
    const out = await h.svc.prepare('o1', 'plugin');
    expect(h.applications.create).toHaveBeenCalledWith({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: 'o1' }, 'plugin');
    expect(h.packages.createAttempt).toHaveBeenCalledWith('a1', { channel: 'EMAIL' }, 'plugin');
    expect(out).toMatchObject({ applicationId: 'a1', channel: 'EMAIL', recipient: { id: 'ch1', value: 'rrhh@acme.test' }, template: { key: 'tech' } });
  });

  it('sin correo de contacto el canal es FORM y no hay destinatario', async () => {
    const h = setup({ channels: [{ id: 'ch2', type: 'FORM', value: 'https://x' }] });
    const out = await h.svc.prepare('o1', 'plugin');
    expect(h.packages.createAttempt).toHaveBeenCalledWith('a1', { channel: 'FORM' }, 'plugin');
    expect(out).toMatchObject({ channel: 'FORM', recipient: null });
  });

  it('recupera la candidatura existente (no crea otra) y reutiliza el intento preparado', async () => {
    const h = setup({});
    h.prisma.submissionAttempt.findFirst.mockImplementation((async ({ where }: { where: { status?: string } }) => (where.status === 'PREPARED' ? { id: 't9', channel: 'EMAIL', status: 'PREPARED' } : null)) as never);
    const out = await h.svc.prepare('o1', 'plugin');
    expect(h.applications.create).not.toHaveBeenCalled();
    expect(h.packages.createAttempt).not.toHaveBeenCalled();
    expect(out.attemptId).toBe('t9');
  });

  it('S11d: al cambiar de canal, el intento PREPARED del canal anterior queda SUPERSEDED (no vivo)', async () => {
    const h = setup({ channels: [{ id: 'ch2', type: 'FORM', value: 'https://x' }] });
    await h.svc.prepare('o1', 'plugin');
    expect(h.prisma.submissionAttempt.updateMany).toHaveBeenCalledWith({
      where: { applicationId: 'a1', status: 'PREPARED', channel: { not: 'FORM' } },
      data: { status: 'SUPERSEDED' },
    });
  });

  it('oferta inexistente: 404', async () => {
    await expect(setup({}).svc.prepare('nope', 'plugin')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ApplicationEmailService · S12 candidatura ya enviada', () => {
  const SENT = { id: 't9', channel: 'EMAIL', status: 'SENT', outreachDraftId: 'd9', gmailMessageId: 'gm-1', updatedAt: new Date('2026-12-01T10:00:00Z') };
  const sentSetup = () => {
    const h = setup({});
    h.prisma.submissionAttempt.findFirst.mockImplementation((async ({ where }: { where: { status?: string } }) => (where.status === 'SENT' ? SENT : null)) as never);
    return h;
  };

  it('prepare: 409 already_sent y no crea intento nuevo', async () => {
    const h = sentSetup();
    await expect(h.svc.prepare('o1', 'plugin')).rejects.toMatchObject({ response: { statusCode: 409, reason: 'already_sent', draftId: 'd9' } });
    expect(h.packages.createAttempt).not.toHaveBeenCalled();
    expect(h.prisma.submissionAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('email-preview: 409 already_sent y no crea ni revisa borradores', async () => {
    const h = sentSetup();
    await expect(h.svc.preview('a1', { subject: 'S', body: 'B', attachCv: true }, 'plugin')).rejects.toMatchObject({ response: { reason: 'already_sent', sentAt: '2026-12-01T10:00:00.000Z' } });
    expect(h.drafts.create).not.toHaveBeenCalled();
    expect(h.drafts.revise).not.toHaveBeenCalled();
  });

  const sentDraft = { id: 'd9', subject: 'Asunto', body: 'Cuerpo', templateKey: 'tech', recipientChannel: { value: 'rrhh@acme.test' } };

  it('sentEmail: con el hash de la aprobación usada igual al reconstruido, devuelve el render como enviado, el destinatario y la fecha del evento SENT', async () => {
    const h = sentSetup();
    h.prisma.outreachDraft.findUnique.mockResolvedValueOnce(sentDraft as never);
    h.prisma.communicationEvent.findFirst.mockResolvedValueOnce({ occurredAt: new Date('2026-12-01T10:05:00Z') } as never);
    h.prisma.outreachApproval.findFirst.mockResolvedValueOnce({ approvedHash: 'ah' } as never);
    expect(await h.svc.sentEmail('a1')).toMatchObject({
      sent: true, sentAt: '2026-12-01T10:05:00.000Z', draftId: 'd9', recipient: 'rrhh@acme.test', subject: 'Asunto',
      html: '<html>x</html>', text: 'texto', attachment: { filename: 'CV_A.pdf' }, reconstructed: true,
    });
    expect(await setup({}).svc.sentEmail('a1')).toEqual({ sent: false });
  });

  it('sentEmail: si la plantilla o el perfil cambiaron (hash distinto) no presenta el render de hoy como enviado: html null, texto guardado y reconstructed=false', async () => {
    const h = sentSetup();
    h.prisma.outreachDraft.findUnique.mockResolvedValueOnce(sentDraft as never);
    h.prisma.outreachApproval.findFirst.mockResolvedValueOnce({ approvedHash: 'otro' } as never);
    expect(await h.svc.sentEmail('a1')).toMatchObject({ sent: true, sentAt: '2026-12-01T10:00:00.000Z', html: null, text: 'Cuerpo', attachment: null, reconstructed: false });
    // Sin poder reconstruirlo (error de render) tampoco.
    const h2 = sentSetup();
    h2.prisma.outreachDraft.findUnique.mockResolvedValueOnce(sentDraft as never);
    h2.snapshots.build.mockRejectedValueOnce(new Error('template version changed'));
    expect(await h2.svc.sentEmail('a1')).toMatchObject({ html: null, text: 'Cuerpo', reconstructed: false });
  });
});

describe('ApplicationEmailService.chooseTemplate', () => {
  it('devuelve clave con motivo y las 5 plantillas', async () => {
    const out = await setup({}).svc.chooseTemplate('a1');
    expect(out.key).toBe('tech');
    expect(out.reason).toMatch(/tecnol/i);
    expect(out.templates.map((t: { key: string }) => t.key)).toEqual(['executive', 'tech', 'corporate', 'creative', 'minimal']);
  });
});

describe('ApplicationEmailService.ensureCv', () => {
  it('usa el CV_PDF existente de la candidatura sin generar otro', async () => {
    const h = setup({ cv: { id: 'old', kind: 'CV_PDF', version: 2 } });
    expect(await h.svc.ensureCv('a1', 'plugin')).toMatchObject({ id: 'old', generated: false });
    expect(h.resumes.previewVersion).not.toHaveBeenCalled();
  });

  it('si no hay, genera el PDF con el motor del CV y lo guarda como artefacto', async () => {
    const h = setup({});
    const out = await h.svc.ensureCv('a1', 'plugin');
    expect(h.resumes.previewVersion).toHaveBeenCalledWith({ header: { name: 'Ana' } });
    const [appId, input] = h.packages.createArtifact.mock.calls[0] as unknown as [string, { kind: string; contentBase64: string; provenance: Record<string, unknown> }];
    expect(appId).toBe('a1');
    expect(input.kind).toBe('CV_PDF');
    expect(Buffer.from(input.contentBase64, 'base64').toString()).toContain('%PDF');
    expect(input.provenance).toMatchObject({ generator: 'resume-master' });
    expect(out).toMatchObject({ id: 'art1', generated: true });
  });

  it('sin CV maestro no se inventa nada: 400', async () => {
    await expect(setup({ master: null }).svc.ensureCv('a1', 'plugin')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ApplicationEmailService.preview', () => {
  const input = { subject: 'Candidatura', body: 'Hola\n\nMe interesa.' };

  it('crea el borrador con plantilla elegida y CV adjunto y devuelve el render exacto', async () => {
    const h = setup({});
    const out = await h.svc.preview('a1', input, 'plugin');
    expect(h.drafts.create).toHaveBeenCalledWith(
      expect.objectContaining({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: 'o1', recipientChannelId: 'ch1', templateKey: 'tech', attachments: ['artifact:art1'] }),
      'plugin',
    );
    expect(out).toMatchObject({ draftId: 'd1', templateKey: 'tech', html: '<html>x</html>', text: 'texto', attachment: { filename: 'CV_A.pdf' } });
  });

  it('con borrador vigente lo revisa (versión nueva) en vez de duplicarlo; mismo contenido no revisa', async () => {
    const same = { id: 'd0', subject: 'Candidatura', body: 'Hola\n\nMe interesa.', templateKey: 'minimal', recipientChannelId: 'ch1', attachments: ['artifact:art1'] };
    const h = setup({ draft: same, cv: { id: 'art1', kind: 'CV_PDF' } });
    await h.svc.preview('a1', { ...input, templateKey: 'minimal' }, 'plugin');
    expect(h.drafts.revise).not.toHaveBeenCalled();
    await h.svc.preview('a1', { ...input, templateKey: 'creative' }, 'plugin');
    expect(h.drafts.revise).toHaveBeenCalledWith('d0', expect.objectContaining({ templateKey: 'creative' }), 'plugin');
  });

  it('un cuerpo más corto (acortamiento) o con la línea de baja del borrador NO se confunde con el mismo', async () => {
    const stored = { id: 'd0', subject: 'Candidatura', body: 'Hola\n\nMe interesa.\n\nBaja: responde BAJA', unsubscribeLine: 'Baja: responde BAJA', templateKey: 'tech', recipientChannelId: 'ch1', attachments: ['artifact:art1'] };
    const h = setup({ draft: stored, cv: { id: 'art1', kind: 'CV_PDF' } });
    // Mismo texto (la línea de baja la pone el servidor): no revisa.
    await h.svc.preview('a1', { subject: 'Candidatura', body: 'Hola\n\nMe interesa.' }, 'plugin');
    expect(h.drafts.revise).not.toHaveBeenCalled();
    // Acortado: prefijo del anterior, pero es otro texto: revisa.
    await h.svc.preview('a1', { subject: 'Candidatura', body: 'Hola' }, 'plugin');
    expect(h.drafts.revise).toHaveBeenCalledWith('d0', expect.objectContaining({ body: 'Hola' }), 'plugin');
  });

  it('sin correo de contacto no hay borrador de correo: 400', async () => {
    await expect(setup({ channels: [] }).svc.preview('a1', input, 'plugin')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ApplicationEmailService.previewDraft', () => {
  const stored = { id: 'd1', jobOpportunityId: 'o1', templateKey: 'creative', templateVersion: 1, subject: 'S', attachments: ['artifact:art1'] };

  it('renderiza el borrador tal cual está guardado y trae la sugerencia del agente aparte', async () => {
    const h = setup({});
    h.prisma.outreachDraft.findUnique.mockImplementation(async () => stored as never);
    const out = await h.svc.previewDraft('d1');
    expect(h.snapshots.build).toHaveBeenCalledWith(stored);
    expect(out).toMatchObject({ draftId: 'd1', templateKey: 'creative', suggested: { key: 'tech' }, html: '<html>x</html>', attachment: { filename: 'CV_A.pdf' } });
    expect(out.templates).toHaveLength(5);
  });

  it('un borrador sin plantilla no tiene vista previa HTML: 400; inexistente: 404', async () => {
    const h = setup({});
    h.snapshots.build.mockResolvedValueOnce(null as never);
    h.prisma.outreachDraft.findUnique.mockImplementation(async () => ({ ...stored, templateKey: null }) as never);
    await expect(h.svc.previewDraft('d1')).rejects.toBeInstanceOf(BadRequestException);
    h.prisma.outreachDraft.findUnique.mockImplementation(async () => null as never);
    await expect(h.svc.previewDraft('x')).rejects.toBeInstanceOf(NotFoundException);
  });
});
