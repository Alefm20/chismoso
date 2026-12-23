import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// El chat carga las skills por área (un plugin por área); el plugin completo
// `findwork` sigue sirviéndolas todas desde skills/.
const root = new URL('../', import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8')) as { name: string };
const list = (path: string) => readdirSync(new URL(path, root)).sort();

describe('plugins de skills por área', () => {
  it('el plugin principal conserva su nombre y sus 7 skills', () => {
    expect(json('.claude-plugin/plugin.json').name).toBe('findwork');
    expect(list('skills/')).toEqual(['buscar-empleadores', 'buscar-empleos', 'evaluar-empresa', 'gestionar-correos', 'ingenieria-cv', 'investigar-empresa', 'prospectar-clientes']);
  });

  it('cada skill está en un solo área y es la misma de skills/', () => {
    const areas = list('plugins/');
    expect(areas).toEqual(['busqueda', 'correo', 'empresas', 'perfil', 'segundo-plano']);
    const found: string[] = [];
    for (const area of areas) {
      expect(json(`plugins/${area}/.claude-plugin/plugin.json`).name).toBe(`findwork-${area}`);
      expect(existsSync(new URL(`plugins/${area}/.mcp.json`, root))).toBe(false);
      for (const skill of list(`plugins/${area}/skills/`)) {
        found.push(skill);
        const file = `skills/${skill}/SKILL.md`;
        expect(readFileSync(new URL(`plugins/${area}/${file}`, root), 'utf8')).toBe(readFileSync(new URL(file, root), 'utf8'));
      }
    }
    expect(found.sort()).toEqual(list('skills/'));
  });
});

describe('rúbrica de prospección', () => {
  it('las tres skills tienen exactamente la misma tabla de niveles', () => {
    const table = (skill: string) => {
      const lines = readFileSync(new URL(`skills/${skill}/SKILL.md`, root), 'utf8').split('\n');
      const start = lines.findIndex((l) => l.startsWith('| Criterio (`scoreBreakdown`)'));
      expect(start).toBeGreaterThan(-1);
      const end = lines.findIndex((l, i) => i > start && !l.startsWith('|'));
      return lines.slice(start, end).join('\n');
    };
    const base = table('prospectar-clientes');
    expect(base.split('\n')).toHaveLength(8);
    expect(table('evaluar-empresa')).toBe(base);
    expect(table('investigar-empresa')).toBe(base);
  });
});
