import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SCOPE_KEYS } from '../scopes/scope-keys.js';
import { scopeDef, toolsForScope } from '../scopes/scope-registry.js';
import { ALL_SKILLS } from '../scopes/scope-skills.js';

// Contrato skills ↔ catálogo: toda tool del plugin que cita una SKILL.md tiene
// que estar expuesta en algún ámbito que carga esa skill (si no, el MCP no la
// registra y la skill falla en el chat).
const CLAUDE_ROOT = resolve(process.cwd(), '../claude');
const MANIFEST: string[] = JSON.parse(readFileSync(resolve(CLAUDE_ROOT, 'tools.manifest.json'), 'utf8')).tools;

// La regla común «Aceptación explícita previa …» enumera tools de todas las
// skills a modo de lista de restricciones, no de uso: se ignora.
const RULE_LINE = /^- \*\*Aceptación explícita previa\*\*/;

function citedTools(md: string): string[] {
  const text = md.split('\n').filter((l) => !RULE_LINE.test(l)).join('\n');
  const found = new Set<string>();
  for (const m of text.matchAll(/mcp__findwork__([a-z][a-z0-9_]*)/g)) found.add(m[1]);
  for (const m of text.matchAll(/`([a-z][a-z0-9_]*)(?:\(|`)/g)) found.add(m[1]);
  return [...found].filter((id) => MANIFEST.includes(id)).sort();
}

describe('skills ↔ catálogo de tools', () => {
  // Sin skills registradas no hay nada que comparar, pero el contrato sigue en pie.
  it('cada tool citada por una skill está en un ámbito que la carga', () => {
    const missing = ALL_SKILLS.flatMap((skill) => {
      const text = readFileSync(resolve(CLAUDE_ROOT, 'skills', skill, 'SKILL.md'), 'utf8');
      const scopes = SCOPE_KEYS.filter((k) => k !== 'all' && scopeDef(k).skills.includes(skill));
      const exposed = new Set(scopes.flatMap((k) => toolsForScope(k).map((t) => t.id)));
      return citedTools(text).filter((id) => !exposed.has(id)).map((id) => `${skill}: ${id}`);
    });
    expect(missing).toEqual([]);
  });
});
