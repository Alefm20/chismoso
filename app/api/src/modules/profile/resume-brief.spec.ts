import { pendingItems, RESUME_SECTIONS, updateBriefSchema, type ResumeBriefState } from './resume-brief.js';

const done = Object.fromEntries(RESUME_SECTIONS.map((k) => [k, { status: 'done' as const }]));
const brief = (extra: Partial<ResumeBriefState> = {}): ResumeBriefState => ({ purpose: 'GENERAL', target: 'Backend', sections: done, ...extra });

describe('ficha del CV', () => {
  it('sin ficha falta el propósito, el objetivo y los 9 apartados', () => {
    expect(pendingItems(null)).toEqual(['purpose', 'target', ...RESUME_SECTIONS]);
  });

  it('está lista cuando todo queda resuelto', () => {
    expect(pendingItems(brief())).toEqual([]);
    expect(pendingItems(brief({ sections: { ...done, projects: { status: 'none', note: 'no tiene' }, softSkills: { status: 'omitted', note: 'no aporta aquí' } } }))).toEqual([]);
  });

  it('«no tengo» y «omitido» necesitan motivo, y el contacto no se puede saltar', () => {
    expect(pendingItems(brief({ sections: { ...done, languages: { status: 'none' } } }))).toEqual(['languages']);
    expect(pendingItems(brief({ sections: { ...done, contact: { status: 'omitted', note: 'x' } } }))).toEqual(['contact']);
  });

  it('rechaza apartados y estados desconocidos', () => {
    expect(updateBriefSchema.safeParse({ sections: { hobbies: { status: 'done' } } }).success).toBe(false);
    expect(updateBriefSchema.safeParse({ sections: { contact: { status: 'quizá' } } }).success).toBe(false);
    expect(updateBriefSchema.safeParse({ purpose: 'JOB', target: 'Acme' }).success).toBe(true);
  });
});
