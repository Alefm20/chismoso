import { BadRequestException } from '@nestjs/common';
import { skillId, type SkillName } from '../scopes/scope-skills.js';

/**
 * Ningún texto de la persona llega a Claude como comando: `claude -p` ejecuta
 * lo que empieza por «/» (`/context`, `/clear`…). Solo se admite
 * `/<skill del ámbito> [texto]`, convertido en una instrucción normal.
 */
export function toClaudeMessage(content: string, skills: readonly SkillName[]): string {
  const text = content.trimStart();
  if (!text.startsWith('/')) return content;
  const [, command, rest] = /^\/(\S*)\s*([\s\S]*)$/.exec(text) as RegExpExecArray;
  const skill = skills.find((s) => s === command);
  if (!skill) {
    throw new BadRequestException(
      skills.length
        ? `comando no disponible en este chat; puedes usar: ${skills.map((s) => `/${s}`).join(', ')}`
        : 'en este chat no hay skills: el mensaje no puede empezar por «/»',
    );
  }
  const instruction = `Usa la skill \`${skillId(skill)}\` para esta petición.`;
  return rest ? `${instruction}\n${rest}` : instruction;
}
