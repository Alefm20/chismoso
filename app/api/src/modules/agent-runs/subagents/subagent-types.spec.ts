import { describe, expect, it } from 'vitest';
import { ALL_SKILLS } from '../../assistant/scopes/scope-skills.js';
import { assertNoExternal, toolDef } from '../../assistant/tools/tool-catalog.js';
import { SUBAGENT_TYPES, subagentTooling, subagentType } from './subagent-types.js';

describe('SUBAGENT_TYPES', () => {
  it('tiene ids únicos y los cinco tipos iniciales', () => {
    const ids = SUBAGENT_TYPES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining(['buscador-empleo', 'buscador-empleadores', 'clasificador-clientes', 'investigador-web', 'evaluador-empresa']),
    );
  });

  for (const t of SUBAGENT_TYPES) {
    describe(t.id, () => {
      it('solo usa tools del catálogo, ninguna external ni de envío', () => {
        for (const id of t.tools) {
          const def = toolDef(id);
          expect(def, id).toBeDefined();
          expect(def?.risk, id).not.toBe('external');
          expect(id).not.toMatch(/^propose_.*send$|^prepare_outreach|^preview_application/);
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

  it('investigador-web no tiene tools de FindWork', () => {
    expect(subagentType('investigador-web')?.tools).toEqual([]);
  });

  it('subagentType busca por id', () => {
    expect(subagentType('investigador-web')?.web).toBe(true);
    expect(subagentType('nope')).toBeUndefined();
  });
});
