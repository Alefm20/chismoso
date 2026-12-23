import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePlanTemplate } from '../../agent-runs/plans/plan-template.js';
import { ALL_SKILLS } from '../scopes/scope-skills.js';

const dir = dirname(fileURLToPath(import.meta.url));

describe('skills de la API', () => {
  it('cada carpeta de skills/ está en el catálogo y al revés', () => {
    const folders = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(folders.sort()).toEqual([...ALL_SKILLS].sort());
  });

  it('todo plan.md es válido y de su skill', () => {
    for (const skill of ALL_SKILLS) {
      const file = join(dir, skill, 'plan.md');
      if (!existsSync(file)) continue; // sin plan.md no se ejecuta en segundo plano
      const r = parsePlanTemplate(readFileSync(file, 'utf8'));
      expect(r.ok ? [] : r.errors, skill).toEqual([]);
      expect(r.ok && r.template.skill).toBe(skill);
    }
  });
});
