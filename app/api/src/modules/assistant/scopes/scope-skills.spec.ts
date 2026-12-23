import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TEST_BACKGROUND_SKILL } from './test-skills.js';
import { CHAT_SKILLS, SKILL_AREAS, hasSkills, skillId, skillPluginDirs, type SkillName } from './scope-skills.js';

function pluginRoot(skills: readonly SkillName[]) {
  const root = mkdtempSync(join(tmpdir(), 'skills-'));
  for (const name of skills) {
    const plugin = join(root, 'plugins', SKILL_AREAS[name]);
    mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
    writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), '{}');
    for (const dir of [join(root, 'skills', name), join(plugin, 'skills', name)]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), '---\nname: x\n---');
    }
  }
  return root;
}

describe('hasSkills (I-C)', () => {
  it('por defecto exige solo las skills del chat, no las de segundo plano', () => {
    const root = pluginRoot(CHAT_SKILLS);
    expect(hasSkills(root)).toBe(true);
    expect(hasSkills(root, [TEST_BACKGROUND_SKILL])).toBe(false);
  });

  it('comprueba la lista que se le pide', () => {
    const root = pluginRoot([TEST_BACKGROUND_SKILL]);
    expect(hasSkills(root, [TEST_BACKGROUND_SKILL])).toBe(true);
    expect(hasSkills(root)).toBe(false);
  });
});

describe('skill de segundo plano', () => {
  it('vive en su propio plugin y no en el chat', () => {
    expect(skillId(TEST_BACKGROUND_SKILL)).toBe('chismoso-segundo-plano:ejemplo-fondo');
    expect(CHAT_SKILLS).not.toContain(TEST_BACKGROUND_SKILL);
  });
});

describe('nombres que no están en el catálogo', () => {
  it.each(['no-existe', 'constructor', '__proto__'])('%s no está instalada ni carga plugins', (name) => {
    expect(hasSkills('/p', [name])).toBe(false);
    expect(skillPluginDirs('/p', [name])).toEqual([]);
  });
});
