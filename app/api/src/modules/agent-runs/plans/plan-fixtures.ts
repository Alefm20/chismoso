// Solo para tests: plantilla plan.md de fixture (el catálogo real aún no tiene skills) y un plan válido.
import '../subagents/test-subagents.js';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CreatePlanInput } from './agent-plans.service.js';

export function fixtureTemplatesDir() {
  const dir = mkdtempSync(join(tmpdir(), 'plan-tpl-'));
  mkdirSync(join(dir, 'ejemplo-mercado'));
  writeFileSync(join(dir, 'ejemplo-mercado', 'plan.md'), readFileSync(new URL('./plan-template.example.md', import.meta.url), 'utf8'));
  return dir;
}

export const validInput = (): CreatePlanInput => ({
  skill: 'ejemplo-mercado',
  title: 'Estudiar un tema',
  scope: 'Madrid, remoto',
  origin: 'CHAT',
  sessionId: 's1',
  questions: [{ question: '¿Zona?', answer: 'Madrid' }],
  contemplates: ['Leer y proponer datos'],
  limits: { knowledge_context: 3, propose_knowledge: 10 },
  budget: { maxClaudeCalls: 6, maxTurnsPerStep: 10, maxMinutes: 30 },
  steps: [
    { order: 1, wave: 1, subagentType: 'ejemplo-lector', title: 'Buscar', instructions: 'busca', dependsOn: [] },
    { order: 2, wave: 1, subagentType: 'investigador-web', title: 'Investigar', instructions: 'investiga', dependsOn: [] },
    { order: 3, wave: 2, subagentType: 'ejemplo-evaluador', title: 'Evaluar', instructions: 'evalúa', dependsOn: [1, 2] },
  ],
});
