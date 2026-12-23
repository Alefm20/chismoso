import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Skills de app/claude que el asistente puede cargar, con su área. Cada área es
// un plugin aparte (app/claude/plugins/<área>) para que un ámbito no cargue las
// de otro; el orden agrupa por área. Una skill entra aquí cuando existen todas sus
// tools (skills/skill-readiness.contract.spec.ts).
export type SkillArea = 'mercado' | 'segundo-plano';
export const SKILL_AREAS: Record<string, SkillArea> = {
  'investigar-competidor': 'mercado',
  'analizar-competencia': 'mercado',
  'emparejar-productos': 'mercado',
  'recoger-precios': 'mercado',
  'crear-receta': 'mercado',
  'revisar-tiodomin': 'mercado',
  'estudio-de-mercado': 'mercado',
  'comparar-producto': 'mercado',
};

export type SkillName = string;

export const ALL_SKILLS: SkillName[] = Object.keys(SKILL_AREAS);

// Skills solo de ejecuciones en segundo plano: el chat no las expone.
export const BACKGROUND_SKILLS: SkillName[] = [];
export const CHAT_SKILLS: SkillName[] = ALL_SKILLS.filter((s) => !BACKGROUND_SKILLS.includes(s));

const areaOf = (name: SkillName): SkillArea | undefined => (Object.hasOwn(SKILL_AREAS, name) ? SKILL_AREAS[name] : undefined);

/** Nombre con el que Claude Code conoce la skill: `<plugin>:<skill>`. */
export const skillId = (name: SkillName) => `chismoso-${areaOf(name) ?? 'desconocida'}:${name}`;

export function skillPluginDirs(root: string, skills: readonly SkillName[]): string[] {
  const areas = skills.map(areaOf).filter((a): a is SkillArea => a !== undefined);
  return [...new Set(areas)].map((area) => join(root, 'plugins', area));
}

/**
 * Están las skills pedidas y sus plugins por área: lo que `claude` va a cargar.
 * Por defecto solo las del chat; las de segundo plano se comprueban aparte.
 */
export function hasSkills(root: string, skills: readonly SkillName[] = CHAT_SKILLS): boolean {
  return skills.every((name) => {
    const area = areaOf(name);
    if (!area) return false;
    const plugin = join(root, 'plugins', area);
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
