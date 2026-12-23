import { describe, expect, it } from 'vitest';
import { planHash, type PlanHashInput } from './plan-hash.js';

const base = (): PlanHashInput => ({
  title: 'Plan',
  skill: 'prospeccion',
  scope: 'empresas',
  contemplates: ['leer empresas'],
  limits: { search: { max: 5 } },
  budget: { maxClaudeCalls: 10, maxTurnsPerStep: 5, maxMinutes: 30 },
  steps: [
    {
      order: 1,
      title: 'Paso',
      wave: 1,
      subagentType: 'a',
      instructions: 'x',
      tools: ['t1'],
      skills: [],
      dependsOn: [],
    },
  ],
});

describe('planHash', () => {
  it('es estable ante otro orden de claves', () => {
    const a = base();
    const b = {
      steps: [
        {
          dependsOn: [],
          skills: [],
          tools: ['t1'],
          instructions: 'x',
          subagentType: 'a',
          wave: 1,
          title: 'Paso',
          order: 1,
        },
      ],
      budget: { maxMinutes: 30, maxTurnsPerStep: 5, maxClaudeCalls: 10 },
      limits: { search: { max: 5 } },
      contemplates: ['leer empresas'],
      scope: 'empresas',
      skill: 'prospeccion',
      title: 'Plan',
    };
    expect(planHash(a)).toBe(planHash(b));
  });
  it('cambia si cambia una tool, el presupuesto o un paso', () => {
    const h = planHash(base());
    const t = base();
    t.steps[0].tools = ['t2'];
    const b = base();
    (b.budget as { maxClaudeCalls: number }).maxClaudeCalls = 11;
    const s = base();
    s.steps[0].instructions = 'y';
    expect(new Set([h, planHash(t), planHash(b), planHash(s)]).size).toBe(4);
  });
  it('cambia si cambian scope, limits, contemplates, dependsOn, wave o el title de un paso', () => {
    const h = planHash(base());
    const variants = [
      { ...base(), scope: 'otro' },
      { ...base(), limits: { search: { max: 6 } } },
      { ...base(), contemplates: ['otra cosa'] },
    ];
    const d = base();
    d.steps[0].dependsOn = [2];
    const w = base();
    w.steps[0].wave = 2;
    const t = base();
    t.steps[0].title = 'Otro';
    const hashes = [...variants, d, w, t].map((p) => planHash(p));
    expect(new Set([h, ...hashes]).size).toBe(7);
  });
  it('no depende del orden del array de pasos ni de claves undefined', () => {
    const two = base();
    two.steps.push({
      order: 2,
      title: 'B',
      wave: 2,
      subagentType: 'a',
      instructions: 'z',
      tools: [],
      skills: [],
      dependsOn: [1],
    });
    const rev = { ...two, steps: [...two.steps].reverse() };
    expect(planHash(rev)).toBe(planHash(two));
    expect(
      planHash({ ...base(), limits: { search: { max: 5 }, extra: undefined } }),
    ).toBe(planHash(base()));
  });
  it('ignora campos que no se aprueban', () => {
    expect(planHash({ ...base(), status: 'RUNNING' } as never)).toBe(
      planHash(base()),
    );
  });
});
