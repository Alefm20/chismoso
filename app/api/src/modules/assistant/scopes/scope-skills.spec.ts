import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAT_SKILLS, SKILL_AREAS, hasSkills, skillId, type SkillName } from './scope-skills.js';

function pluginRoot(skills: readonly SkillName[]) {
  const root = mkdtempSync(join(tmpdir(), 'fw-skills-'));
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
    expect(hasSkills(root, ['investigar-empresa'])).toBe(false);
  });

  it('comprueba la lista que se le pide', () => {
    const root = pluginRoot(['investigar-empresa']);
    expect(hasSkills(root, ['investigar-empresa'])).toBe(true);
    expect(hasSkills(root)).toBe(false);
  });
});

describe('investigar-empresa en su propio plugin', () => {
  it('vive en segundo-plano y no en empresas ni en el chat', () => {
    expect(SKILL_AREAS['investigar-empresa']).toBe('segundo-plano');
    expect(skillId('investigar-empresa')).toBe('findwork-segundo-plano:investigar-empresa');
    expect(CHAT_SKILLS).not.toContain('investigar-empresa');
  });
});
