// Solo para tests: importar este módulo ANTES que el resto registra dos skills
// de ejemplo (una del chat y otra de segundo plano). El catálogo real está vacío.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_SKILLS, BACKGROUND_SKILLS, CHAT_SKILLS, SKILL_AREAS } from './scope-skills.js';

export const TEST_SKILL = 'ejemplo-mercado';
export const TEST_BACKGROUND_SKILL = 'ejemplo-fondo';

if (!ALL_SKILLS.includes(TEST_SKILL)) {
  SKILL_AREAS[TEST_SKILL] = 'mercado';
  SKILL_AREAS[TEST_BACKGROUND_SKILL] = 'segundo-plano';
  ALL_SKILLS.push(TEST_SKILL, TEST_BACKGROUND_SKILL);
  CHAT_SKILLS.push(TEST_SKILL);
  BACKGROUND_SKILLS.push(TEST_BACKGROUND_SKILL);
}

/** Carpeta como skills/: `<skill>/SKILL.md` por cada skill pedida. */
export function testSkillsSource(skills: readonly string[] = ALL_SKILLS) {
  const dir = mkdtempSync(join(tmpdir(), 'chismoso-skills-'));
  for (const name of skills) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: Descripción de ${name}\n---\n\nCuerpo\n`);
  }
  return dir;
}
