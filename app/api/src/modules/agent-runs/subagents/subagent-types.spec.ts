import { describe, expect, it } from 'vitest';
import { ALL_SKILLS } from '../../assistant/scopes/scope-skills.js';
import { assertNoExternal, toolDef } from '../../assistant/tools/tool-catalog.js';
import { SUBAGENT_TYPES, subagentTooling, subagentType } from './subagent-types.js';

describe('SUBAGENT_TYPES', () => {
  it('investigador-web y explorador-sitio: quien busca en la web no toca recetas, y al revés', () => {
    expect(SUBAGENT_TYPES.map((t) => t.id)).toEqual(['investigador-web', 'explorador-sitio']);
    expect(subagentType('explorador-sitio')).toMatchObject({ web: false, tools: ['read_page', 'save_recipe_draft', 'test_recipe'] });
  });

  for (const t of SUBAGENT_TYPES) {
    describe(t.id, () => {
      it('solo usa tools del catálogo, ninguna external ni de envío', () => {
        for (const id of t.tools) {
          const def = toolDef(id);
          expect(def, id).toBeDefined();
          expect(def?.risk, id).not.toBe('external');
          expect(id).not.toMatch(/send|mail|approve|confirm/);
        }
      });
      it('tiene skills válidas, maxTurns > 0 y textos', () => {
        for (const s of t.skills) expect(ALL_SKILLS).toContain(s);
        expect(t.maxTurns).toBeGreaterThan(0);
        expect(t.role.length).toBeGreaterThan(0);
        expect(t.description.length).toBeGreaterThan(0);
      });
      it('subagentTooling pasa assertNoExternal', () => {
        const tooling = subagentTooling(t);
        expect(() => assertNoExternal(tooling.tools)).not.toThrow();
        expect(tooling.tools.map((x) => x.id)).toEqual(t.tools);
        expect(tooling.web).toBe(t.web);
        expect(tooling.skills).toEqual(t.skills);
      });
    });
  }

  it('investigador-web no tiene tools de Chismoso', () => {
    expect(subagentType('investigador-web')?.tools).toEqual([]);
  });

  it('subagentType busca por id', () => {
    expect(subagentType('investigador-web')?.web).toBe(true);
    expect(subagentType('nope')).toBeUndefined();
  });
});
