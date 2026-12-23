import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePlanTemplate } from '../../agent-runs/plans/plan-template.js';
import { ALL_SKILLS } from '../scopes/scope-skills.js';

const dir = dirname(fileURLToPath(import.meta.url));
// Sin subagente que encaje (trabajo conversacional con la persona): no se ejecutan en segundo plano.
const WITHOUT_PLAN = ['gestionar-correos', 'ingenieria-cv'];

describe('plan.md de las skills', () => {
  it.each(ALL_SKILLS.filter((s) => !WITHOUT_PLAN.includes(s)))('%s tiene un plan.md válido de su skill', (skill) => {
    const file = join(dir, skill, 'plan.md');
    expect(existsSync(file)).toBe(true);
    const r = parsePlanTemplate(readFileSync(file, 'utf8'));
    expect(r.ok ? [] : r.errors).toEqual([]);
    expect(r.ok && r.template.skill).toBe(skill);
  });

  it.each(WITHOUT_PLAN)('%s no se ejecuta en segundo plano (sin plan.md)', (skill) => {
    expect(ALL_SKILLS).toContain(skill);
    expect(existsSync(join(dir, skill, 'plan.md'))).toBe(false);
  });
});
