import {
  PROSPECT_SCORE_LEVELS,
  buildScoreRationale,
  capNeed,
  nextCertainty,
  normalizeBreakdown,
  objectiveContactScore,
  objectiveLocationScore,
  PROSPECT_SCORE_MAX,
  classifyProspect,
  prospectScoreTotal,
} from './prospect-score.js';

describe('prospect score', () => {
  it('sums the six criteria and caps the maxima at 100', () => {
    expect(Object.values(PROSPECT_SCORE_MAX).reduce((a, b) => a + b, 0)).toBe(
      100,
    );
    expect(
      prospectScoreTotal({
        services: 25,
        need: 20,
        economic: 10,
        contact: 5,
        external: 10,
        location: 10,
      }),
    ).toBe(80);
  });

  it.each([
    [100, 'Prioritario'],
    [85, 'Prioritario'],
    [84, 'Interesante'],
    [70, 'Interesante'],
    [69, 'Potencial'],
    [50, 'Potencial'],
    [49, 'Baja'],
    [0, 'Baja'],
  ])('classifies %d as %s', (score, label) => {
    expect(classifyProspect(score)).toBe(label);
  });

  it('returns null without a score', () => {
    expect(classifyProspect(null)).toBeNull();
  });
});

describe('prospect score levels (R1 · P1)', () => {
  it('anchors services/need/economic/external and leaves contact/location to the server', () => {
    const points = (k: keyof typeof PROSPECT_SCORE_LEVELS) => {
      const l = PROSPECT_SCORE_LEVELS[k];
      return 'levels' in l ? l.levels.map((x) => x.points) : null;
    };
    expect(points('services')).toEqual([0, 8, 16, 25]);
    expect(points('need')).toEqual([0, 8, 16, 25]);
    expect(points('economic')).toEqual([0, 5, 10, 15]);
    expect(points('external')).toEqual([0, 5, 10, 15]);
    expect(points('contact')).toBeNull();
    expect(points('location')).toBeNull();
    expect(PROSPECT_SCORE_LEVELS.contact).toEqual({ computedByServer: true, description: expect.stringContaining('servidor') });
    for (const k of ['services', 'need', 'economic', 'external'] as const) {
      const l = PROSPECT_SCORE_LEVELS[k];
      if ('levels' in l) for (const x of l.levels) expect(x.description.length).toBeGreaterThan(0);
    }
  });
});

describe('objective criteria (R1 · P2)', () => {
  it.each([
    ['CDMX', 10],
    ['cdmx', 10],
    ['ZM', 7],
    ['REMOTE', 4],
    ['Monterrey', 2],
    ['', null],
    ['  ', null],
    [null, null],
    [undefined, null],
  ])('location %s -> %s', (metro, score) => {
    expect(objectiveLocationScore(metro)).toBe(score);
  });

  it('contact: EMAIL 10, FORM 7, only OTHER 5, none 0 (only with sourceUrl)', () => {
    const c = (type: string, sourceUrl: string | null = 'https://a.mx') => ({ type, sourceUrl });
    expect(objectiveContactScore([c('OTHER'), c('EMAIL')])).toBe(10);
    expect(objectiveContactScore([c('OTHER'), c('FORM')])).toBe(7);
    expect(objectiveContactScore([c('OTHER')])).toBe(5);
    expect(objectiveContactScore([c('EMAIL', null)])).toBe(0);
    expect(objectiveContactScore([])).toBe(0);
  });

  it('caps INFERRED need at 12', () => {
    expect(capNeed(25, 'INFERRED')).toBe(12);
    expect(capNeed(8, 'INFERRED')).toBe(8);
    expect(capNeed(25, 'DEMONSTRATED')).toBe(25);
    expect(capNeed(25, null)).toBe(25);
  });

  it('normalizeBreakdown applies the three rules and keeps the model values and reasons', () => {
    const model = { services: 16, need: 20, economic: 10, contact: 9, external: 5, location: 10 };
    const r = normalizeBreakdown(model, {
      metroArea: 'ZM',
      needKind: 'INFERRED',
      contacts: [{ type: 'EMAIL', sourceUrl: 'https://a.mx/contacto' }],
    });
    expect(r.breakdown).toEqual({ services: 16, need: 12, economic: 10, contact: 10, external: 5, location: 7 });
    expect(r.model).toEqual(model);
    expect(r.serverReasons.contact).toMatch(/servidor.*correo.*el modelo dio 9/);
    expect(r.serverReasons.location).toMatch(/el modelo dio 10/);
    expect(r.serverReasons.need).toMatch(/el modelo dio 20/);
    expect(r.serverReasons.services).toBeUndefined();
  });

  it('without metroArea, location is the model value capped at 5', () => {
    const base = { services: 0, need: 0, economic: 0, contact: 0, external: 0 };
    expect(normalizeBreakdown({ ...base, location: 9 }, { contacts: [] }).breakdown.location).toBe(5);
    const same = normalizeBreakdown({ ...base, location: 3 }, { contacts: [] });
    expect(same.breakdown.location).toBe(3);
    expect(same.serverReasons).toEqual({});
  });
});

describe('nextCertainty (R1 · P5)', () => {
  const ctx = { factEvidenceCount: 2, needKind: null, hasHiringSignals: false };
  it('only moves up from INSUFFICIENT_INFO', () => {
    expect(nextCertainty('INSUFFICIENT_INFO', { ...ctx, factEvidenceCount: 1 })).toBe('INSUFFICIENT_INFO');
    expect(nextCertainty('INSUFFICIENT_INFO', ctx)).toBe('RELEVANT_NOT_CONFIRMED');
    expect(nextCertainty('INSUFFICIENT_INFO', { ...ctx, needKind: 'DEMONSTRATED' })).toBe('COMPANY_WITH_SIGNALS');
    expect(nextCertainty('INSUFFICIENT_INFO', { ...ctx, hasHiringSignals: true })).toBe('COMPANY_WITH_SIGNALS');
    expect(nextCertainty('INSUFFICIENT_INFO', { ...ctx, factEvidenceCount: 0, hasHiringSignals: true })).toBe('INSUFFICIENT_INFO');
    expect(nextCertainty('RELEVANT_NOT_CONFIRMED', { ...ctx, needKind: 'DEMONSTRATED' })).toBe('RELEVANT_NOT_CONFIRMED');
    expect(nextCertainty('COMPANY_WITH_SIGNALS', { ...ctx, factEvidenceCount: 0 })).toBe('COMPANY_WITH_SIGNALS');
  });
});

describe('buildScoreRationale (R1 · P3)', () => {
  it('merges the model reasons with the server reasons and the model value', () => {
    const n = normalizeBreakdown(
      { services: 16, need: 8, economic: 5, contact: 9, external: 0, location: 10 },
      { metroArea: 'CDMX', contacts: [{ type: 'EMAIL', sourceUrl: 'https://a.mx' }] },
    );
    expect(
      buildScoreRationale({ services: { reason: 'Ofrece cursos', evidenceUrls: ['https://a.mx/cursos'] }, contact: { reason: 'Correo en web', evidenceUrls: [] } }, n),
    ).toEqual({
      services: { reason: 'Ofrece cursos', evidenceUrls: ['https://a.mx/cursos'] },
      contact: {
        reason: 'Correo en web',
        evidenceUrls: [],
        serverReason: 'calculado por el servidor: correo con fuente (el modelo dio 9)',
        modelValue: 9,
      },
    });
    expect(buildScoreRationale(undefined, normalizeBreakdown({ services: 0, need: 0, economic: 0, contact: 0, external: 0, location: 0 }, { contacts: [] }))).toBeNull();
  });
});
