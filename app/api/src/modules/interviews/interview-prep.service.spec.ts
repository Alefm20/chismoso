import { InterviewPrepService } from './interview-prep.service.js';

function setup(attempt: unknown, artifact: unknown, draft: unknown = { attachments: ['artifact:art1'] }) {
  const prisma = {
    interview: {
      findUnique: vi.fn(async () => ({
        id: 'i1', notes: null, prepNotes: null,
        application: { id: 'a1', stage: 'INTERVIEW', createdAt: new Date(), jobOpportunity: null, companyTarget: null },
      })),
    },
    resumeDocument: { findFirst: vi.fn(async () => ({ id: 'r1', version: 3 })) },
    submissionAttempt: { findFirst: vi.fn(async () => attempt) },
    outreachDraft: { findUnique: vi.fn(async () => draft) },
    applicationArtifact: { findFirst: vi.fn(async () => artifact) },
  };
  return { svc: new InterviewPrepService(prisma as never), prisma };
}

describe('InterviewPrepService · CV realmente enviado (B2-S7)', () => {
  const sent = { id: 't1', status: 'SENT', outreachDraftId: 'd1', updatedAt: new Date('2026-11-30T10:00:00Z') };
  const art = { id: 'art1', applicationId: 'a1', kind: 'CV_PDF', version: 2, sha256: 'ab'.repeat(32), filename: 'cv.pdf' };

  it('enlaza el artefacto del intento SENT (no «el último CV guardado»)', async () => {
    const h = setup(sent, art);
    const out = await h.svc.prep('i1');
    expect(h.prisma.submissionAttempt.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ applicationId: 'a1', status: 'SENT' }) }));
    expect(out.sentResume).toMatchObject({
      source: expect.stringContaining('SENT'),
      data: { artifactId: 'art1', version: 2, sha256: art.sha256, attemptId: 't1', downloadPath: '/api/applications/a1/artifacts/art1/file', applicationPath: '/applications/a1' },
    });
  });

  it('S11e: la procedencia del último CV guardado manda a «CV enviado», sin la clave interna sentResume', async () => {
    const out = await setup(sent, art).svc.prep('i1');
    expect(out.resume?.source).toContain('CV enviado');
    expect(out.resume?.source).not.toContain('sentResume');
  });

  it('sin intento enviado (o sin PDF adjunto) lo dice con null, sin inventar', async () => {
    expect((await setup(null, null).svc.prep('i1')).sentResume).toBeNull();
    expect((await setup(sent, null, { attachments: [] }).svc.prep('i1')).sentResume).toBeNull();
    expect((await setup(sent, null).svc.prep('i1')).sentResume).toBeNull();
  });
});
