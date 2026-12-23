// Solo para tests: plantilla plan.md de fixture (no se toca src/assistant/skills) y un plan válido.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CreatePlanInput } from './agent-plans.service.js';

export function fixtureTemplatesDir() {
  const dir = mkdtempSync(join(tmpdir(), 'plan-tpl-'));
  mkdirSync(join(dir, 'buscar-empleadores'));
  writeFileSync(join(dir, 'buscar-empleadores', 'plan.md'), readFileSync(new URL('./plan-template.example.md', import.meta.url), 'utf8'));
  return dir;
}

export const validInput = (): CreatePlanInput => ({
  skill: 'buscar-empleadores',
  title: 'Buscar empresas',
  scope: 'Madrid, remoto',
  origin: 'CHAT',
  sessionId: 's1',
  questions: [{ question: '¿Zona?', answer: 'Madrid' }],
  contemplates: ['Buscar y guardar empresas'],
  limits: { run_osm_search: 3, create_company_target: 10 },
  budget: { maxClaudeCalls: 6, maxTurnsPerStep: 10, maxMinutes: 30 },
  steps: [
    { order: 1, wave: 1, subagentType: 'buscador-empleadores', title: 'Buscar', instructions: 'busca', dependsOn: [] },
    { order: 2, wave: 1, subagentType: 'investigador-web', title: 'Investigar', instructions: 'investiga', dependsOn: [] },
    { order: 3, wave: 2, subagentType: 'evaluador-empresa', title: 'Evaluar', instructions: 'evalúa', dependsOn: [1, 2] },
  ],
});
