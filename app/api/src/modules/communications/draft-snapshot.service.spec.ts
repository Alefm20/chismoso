import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { computeDraftHash } from '../drafts/draft-hash.js';
import { emailTemplateVersion } from '../email-templates/index.js';
import { personalProfileSchema, PREVIEW_BODY, renderPersonalPreview } from '../profile/personal-profile.js';
import { renderEmail, DEFAULT_EMAIL_TEMPLATE } from '../email-templates/index.js';
import { attachmentFilename, DraftSnapshotService, SnapshotError, signatureFromHeader } from './draft-snapshot.service.js';

const PDF = Buffer.from('%PDF-1.4 cv');
const SHA = createHash('sha256').update(PDF).digest('hex');
const HEADER = { name: 'Ana Pérez', title: 'Ingeniera de software', email: 'ana@example.com', phone: '+34 600 000 000', links: [{ label: 'LinkedIn', url: 'https://linkedin.com/in/ana' }, { label: 'Portfolio', url: 'https://ana.dev' }] };

function setup(over: { draft?: Record<string, unknown>; bytes?: Buffer | Error; artifact?: Record<string, unknown> | null; master?: unknown; personal?: Record<string, unknown> } = {}) {
  const prisma = {
    applicationArtifact: {
      findUnique: vi.fn().mockResolvedValue(over.artifact === undefined ? { id: 'ar-1', applicationId: 'app-1', kind: 'CV_PDF', application: { jobOpportunityId: 'job-1' } } : over.artifact),
    },
    contactChannel: { findUnique: vi.fn().mockResolvedValue({ id: 'ch-1', value: ' RRHH@Acme.com ' }) },
    jobOpportunity: { findUnique: vi.fn().mockResolvedValue({ title: 'Ingeniero Backend', company: { name: 'Acme S.L.' } }) },
  };
  const packages = {
    readArtifactBytes: vi.fn().mockImplementation(() => (over.bytes instanceof Error ? Promise.reject(over.bytes) : Promise.resolve({ bytes: over.bytes ?? PDF }))),
  };
  const profile = {
    getResumeMaster: vi.fn().mockResolvedValue(over.master === undefined ? { content: { header: HEADER } } : over.master),
    getPersonal: vi.fn().mockResolvedValue(personalProfileSchema.parse(over.personal ?? {})),
  };
  const service = new DraftSnapshotService(prisma as never, packages as never, profile as never);
  const draft = {
    id: 'dr-1',
    subject: 'Candidatura',
    body: 'Hola,\n\nMe interesa el puesto.',
    recipientChannelId: 'ch-1',
    attachments: ['artifact:ar-1'],
    templateKey: 'tech',
    templateVersion: emailTemplateVersion('tech'),
    jobOpportunityId: 'job-1',
    ...over.draft,
  };
  return { service, draft, packages, prisma };
}

describe('DraftSnapshotService', () => {
  it('borrador clásico (sin plantilla ni artefacto) -> null: rige el hash de siempre', async () => {
    const { service, draft } = setup({ draft: { templateKey: null, attachments: [] } });
    expect(await service.build(draft)).toBeNull();
  });

  it('el hash de aprobación cubre la dirección actual del canal (normalizada)', async () => {
    const a = setup();
    const first = (await a.service.build(a.draft))!;
    expect(first.recipientAddress).toBe('rrhh@acme.com');
    const b = setup();
    b.prisma.contactChannel.findUnique.mockResolvedValue({ id: 'ch-1', value: 'otra@acme.com' });
    const moved = (await b.service.build(b.draft))!;
    expect(moved.approvalHash).not.toBe(first.approvalHash);
    // Mismo resultado con el valor en otra grafía.
    const c = setup();
    c.prisma.contactChannel.findUnique.mockResolvedValue({ id: 'ch-1', value: 'rrhh@acme.com' });
    expect((await c.service.build(c.draft))!.approvalHash).toBe(first.approvalHash);
  });

  it('S8: la línea de baja del borrador pasa al pie del render y sigue en el texto plano', async () => {
    const LINE = 'Si no deseas recibir más correos míos, responde con la palabra BAJA y no volveré a escribirte.';
    const { service, draft } = setup({ draft: { body: `Hola,\n\nMe interesa el puesto.\n\n${LINE}`, unsubscribeLine: LINE } });
    const snap = (await service.build(draft))!;
    expect(snap.mail.html!.split(LINE)).toHaveLength(2);
    expect(snap.mail.html).not.toMatch(/<p [^>]*>[^<]*BAJA/);
    expect(snap.mail.body.endsWith(`${LINE}\n`)).toBe(true);
    expect(snap.mail.html).toContain('Ingeniero Backend');
    expect(snap.mail.html).not.toMatch(/<p [^>]*>[^<]*Adjunto/);
  });

  it('con plantilla y adjunto: HTML + texto renderizados, PDF verificado y nombre saneado', async () => {
    const { service, draft, packages } = setup();
    const snap = (await service.build(draft))!;
    expect(snap.mail.html).toContain('<html');
    expect(snap.mail.body).toContain('Ana Pérez');
    expect(snap.mail.body).toContain('Adjunto: CV_Ana_Perez_Acme_Ingeniero_Backend.pdf');
    expect(snap.mail.attachments).toEqual([]);
    expect(snap.mail.mimeAttachments).toEqual([{ filename: 'CV_Ana_Perez_Acme_Ingeniero_Backend.pdf', contentType: 'application/pdf', content: PDF }]);
    expect(snap.approvedAttachments).toEqual([{ artifactId: 'ar-1', sha256: SHA, filename: 'CV_Ana_Perez_Acme_Ingeniero_Backend.pdf' }]);
    expect(packages.readArtifactBytes).toHaveBeenCalledWith('app-1', 'ar-1');
    expect(snap.approvalHash).not.toBe(computeDraftHash({ body: draft.body, recipientChannelId: 'ch-1', attachments: draft.attachments }));
  });

  it('el hash cambia con la plantilla, el asunto, el texto, la firma y el PDF', async () => {
    const base = (await setup().service.build(setup().draft))!.approvalHash;
    expect((await setup().service.build(setup().draft))!.approvalHash).toBe(base); // determinista
    for (const draft of [{ templateKey: 'executive', templateVersion: emailTemplateVersion('executive') }, { subject: 'Otro asunto' }, { body: 'Hola,\n\nOtro texto.' }]) {
      const s = setup({ draft });
      expect((await s.service.build(s.draft))!.approvalHash).not.toBe(base);
    }
    const sig = setup({ master: { content: { header: { ...HEADER, phone: '+34 611 111 111' } } } });
    expect((await sig.service.build(sig.draft))!.approvalHash).not.toBe(base);
    const pdf = setup({ bytes: Buffer.from('%PDF-1.4 otro') });
    expect((await pdf.service.build(pdf.draft))!.approvalHash).not.toBe(base);
  });

  it('bloquea (SnapshotError) si cambió la versión de la plantilla, el PDF está alterado o es de otra candidatura', async () => {
    const stale = setup({ draft: { templateVersion: 99 } });
    await expect(stale.service.build(stale.draft)).rejects.toBeInstanceOf(SnapshotError);
    const tampered = setup({ bytes: new Error('artifact sha256 mismatch') });
    await expect(tampered.service.build(tampered.draft)).rejects.toThrow(/unreadable/);
    const other = setup({ artifact: { id: 'ar-1', applicationId: 'app-2', kind: 'CV_PDF', application: { jobOpportunityId: 'job-2' } } });
    await expect(other.service.build(other.draft)).rejects.toThrow(/another application/);
    const notCv = setup({ artifact: { id: 'ar-1', applicationId: 'app-1', kind: 'COMMON_ANSWERS', application: { jobOpportunityId: 'job-1' } } });
    await expect(notCv.service.build(notCv.draft)).rejects.toThrow(/CV PDF/);
    const noProfile = setup({ master: null });
    await expect(noProfile.service.build(noProfile.draft)).rejects.toThrow(/signature/);
  });

  it('solo adjunto (sin plantilla): texto plano tal cual + PDF', async () => {
    const { service, draft } = setup({ draft: { templateKey: null, templateVersion: null } });
    const snap = (await service.build(draft))!;
    expect(snap.mail.html).toBeUndefined();
    expect(snap.mail.body).toBe(draft.body);
    expect(snap.mail.mimeAttachments).toHaveLength(1);
  });

  it('nombre de adjunto saneado: sin tildes, separadores ni cabeceras', () => {
    expect(attachmentFilename('Ana\r\nPérez', 'X/B "C"', 'Dev; <Sr>')).toBe('CV_Ana_Perez_X_B_Dev_Sr.pdf');
    expect(attachmentFilename('', '', '')).toBe('CV_Candidatura.pdf');
  });

  it('S9: nombre corto: nombre y apellido, empresa y puesto con palabras significativas, máx. 60 caracteres, ASCII', () => {
    expect(attachmentFilename('Ana María Pérez García', 'Acme Soluciones de Software S.L.', 'Ingeniero/a de Software Backend Senior (Remoto, Europa) - Equipo de Plataforma'))
      .toBe('CV_Ana_Perez_Acme_Soluciones_Ingeniero_Software_Backend.pdf');
    const long = attachmentFilename('Alejandro Fernández-Montenegro', 'Corporación Internacional de Telecomunicaciones y Servicios Digitales', 'Responsable de Desarrollo de Negocio Internacional para Latinoamérica');
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long).toMatch(/^CV_[A-Za-z0-9_]+\.pdf$/);
    expect(long.startsWith('CV_Alejandro_')).toBe(true);
    // Un solo apellido, o nombre sin apellido.
    expect(attachmentFilename('Ana', 'Acme', 'Dev')).toBe('CV_Ana_Acme_Dev.pdf');
    expect(attachmentFilename('Ana Pérez', 'Mail Co', 'Ingeniero Backend')).toBe('CV_Ana_Perez_Mail_Co_Ingeniero_Backend.pdf');
  });

  it('S13: el nombre sale en formato nombre propio aunque el perfil lo guarde en mayúsculas', () => {
    expect(attachmentFilename('ALEJANDRO FORCELLEDO', 'Empresa Prueba', 'Puesto prueba')).toBe('CV_Alejandro_Forcelledo_Empresa_Prueba_Puesto_prueba.pdf');
    expect(attachmentFilename('ana maría pérez garcía', 'Acme', 'Dev')).toBe('CV_Ana_Perez_Acme_Dev.pdf');
    expect(attachmentFilename('Ana McDonald', 'Acme', 'Dev')).toBe('CV_Ana_McDonald_Acme_Dev.pdf');
    const long = attachmentFilename('ALEJANDRO FERNÁNDEZ-MONTENEGRO', 'Corporación Internacional de Telecomunicaciones', 'Responsable de Desarrollo de Negocio');
    expect(long).toMatch(/^CV_Alejandro_Fernandez_Montenegro_[A-Za-z0-9_]+\.pdf$/);
    expect(long.length).toBeLessThanOrEqual(60);
  });

  it('la firma sale solo de la cabecera verificada (nada inventado)', () => {
    expect(signatureFromHeader(HEADER)).toEqual({ fullName: 'Ana Pérez', targetRole: 'Ingeniera de software', phone: '+34 600 000 000', email: 'ana@example.com', linkedin: 'https://linkedin.com/in/ana', portfolio: 'https://ana.dev' });
    expect(signatureFromHeader({ name: 'X' })).toMatchObject({ fullName: 'X', linkedin: undefined, portfolio: undefined });
  });
});

describe('DraftSnapshotService.signature (S2: datos personales > CV)', () => {
  const PERSONAL = { fullName: 'Ana Personal', headline: 'Staff Engineer', email: 'ana@personal.dev', phone: '+34 611 111 111', linkedinUrl: 'https://linkedin.com/in/ana-p', websiteUrl: 'https://ana-web.dev', githubUrl: 'https://github.com/ana' };

  it('con nombre en datos personales, firma con ellos (mapeo compartido)', async () => {
    expect(await setup({ personal: PERSONAL }).service.signature()).toEqual({
      fullName: 'Ana Personal', targetRole: 'Staff Engineer', email: 'ana@personal.dev', phone: '+34 611 111 111', linkedin: 'https://linkedin.com/in/ana-p', portfolio: 'https://ana-web.dev/',
    });
  });

  it('portfolioUrl tiene prioridad sobre websiteUrl', async () => {
    expect((await setup({ personal: { ...PERSONAL, portfolioUrl: 'https://port.dev' } }).service.signature()).portfolio).toBe('https://port.dev/');
  });

  it('sin nombre en datos personales, respaldo a la cabecera del CV', async () => {
    expect(await setup({ personal: { headline: 'Solo titular' } }).service.signature()).toEqual(signatureFromHeader(HEADER));
  });

  it('sin datos personales ni CV, SnapshotError', async () => {
    await expect(setup({ master: null }).service.signature()).rejects.toThrow(SnapshotError);
  });

  it('la vista previa usa exactamente la misma firma que el envío', async () => {
    const sig = await setup({ personal: PERSONAL }).service.signature();
    const preview = renderPersonalPreview(personalProfileSchema.parse(PERSONAL));
    const real = renderEmail(DEFAULT_EMAIL_TEMPLATE, { bodyText: PREVIEW_BODY, signature: sig });
    expect(preview).toEqual(real);
  });

  it('AC6: cambiar los datos personales tras construir el snapshot cambia el approvalHash', async () => {
    const before = setup({ personal: PERSONAL });
    const first = (await before.service.build(before.draft))!;
    const after = setup({ personal: { ...PERSONAL, phone: '+34 622 222 222' } });
    expect((await after.service.build(after.draft))!.approvalHash).not.toBe(first.approvalHash);
    const same = setup({ personal: PERSONAL });
    expect((await same.service.build(same.draft))!.approvalHash).toBe(first.approvalHash);
  });
});
