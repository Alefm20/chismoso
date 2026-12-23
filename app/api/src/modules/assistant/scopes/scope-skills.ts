import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Skills de findwork-claude que el chat puede cargar. Cada área es un plugin
// aparte (findwork-claude/plugins/<área>) para que un ámbito no cargue las de
// otro; el orden agrupa por área.
export const SKILL_AREAS = {
  'buscar-empleadores': 'busqueda',
  'buscar-empleos': 'busqueda',
  'prospectar-clientes': 'busqueda',
  'evaluar-empresa': 'empresas',
  'gestionar-correos': 'correo',
  'investigar-empresa': 'segundo-plano',
  'ingenieria-cv': 'perfil',
} as const;

export type SkillName = keyof typeof SKILL_AREAS;

export const ALL_SKILLS = Object.keys(SKILL_AREAS) as SkillName[];

// Skills solo de ejecuciones en segundo plano (enriquecimiento con IA): el chat no las expone.
export const BACKGROUND_SKILLS: readonly SkillName[] = ['investigar-empresa'];
export const CHAT_SKILLS = ALL_SKILLS.filter((s) => !BACKGROUND_SKILLS.includes(s));

/** Nombre con el que Claude Code conoce la skill: `<plugin>:<skill>`. */
export const skillId = (name: SkillName) => `findwork-${SKILL_AREAS[name]}:${name}`;

export function skillPluginDirs(root: string, skills: readonly SkillName[]): string[] {
  return [...new Set(skills.map((s) => SKILL_AREAS[s]))].map((area) => join(root, 'plugins', area));
}

/**
 * Están las skills pedidas y sus plugins por área: lo que `claude` va a cargar.
 * Por defecto solo las del chat; las de segundo plano se comprueban aparte.
 */
export function hasSkills(root: string, skills: readonly SkillName[] = CHAT_SKILLS): boolean {
  return skills.every((name) => {
    const plugin = join(root, 'plugins', SKILL_AREAS[name]);
    return [
      join(root, 'skills', name, 'SKILL.md'),
      join(plugin, '.claude-plugin', 'plugin.json'),
      join(plugin, 'skills', name, 'SKILL.md'),
    ].every((file) => existsSync(file));
  });
}

export interface SkillView {
  name: SkillName;
  description: string;
}

/** La descripción es la del frontmatter de su SKILL.md (vacía si no se puede leer). */
export function skillView(root: string, name: SkillName): SkillView {
  let description = '';
  try {
    const text = readFileSync(join(root, 'skills', name, 'SKILL.md'), 'utf8');
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
    description = /^description:[ \t]*(.+)$/m.exec(frontmatter)?.[1].trim() ?? '';
  } catch {
    // plugin sin ese fichero: se lista la skill sin descripción
  }
  return { name, description };
}
