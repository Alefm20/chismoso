import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// El chat carga las skills por área (un plugin por área); el plugin principal
// las sirve todas desde skills/. Hasta S8 no hay ninguna: estas comprobaciones
// admiten carpetas vacías y vigilan las que se añadan.
const root = new URL('../', import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8')) as { name: string };
// Sin los .gitkeep que conservan en git las carpetas vacías.
const list = (path: string) => readdirSync(new URL(path, root)).filter((name) => name !== '.gitkeep').sort();

describe('plugins de skills por área', () => {
  // La API permite las tools como `mcp__chismoso__*`: los dos nombres cambian a la vez.
  it('el plugin principal y su servidor MCP se llaman chismoso', () => {
    expect(json('.claude-plugin/plugin.json').name).toBe('chismoso');
    const mcp = JSON.parse(readFileSync(new URL('.mcp.json', root), 'utf8')) as { mcpServers: object };
    expect(Object.keys(mcp.mcpServers)).toEqual(['chismoso']);
    expect(json('package.json').name).toBe('chismoso-claude');
    expect(json('package-lock.json').name).toBe('chismoso-claude');
  });

  it('solo existen las áreas mercado y segundo-plano, con su nombre y sin MCP propio', () => {
    const areas = list('plugins/');
    expect(areas).toEqual(['mercado', 'segundo-plano']);
    for (const area of areas) {
      expect(json(`plugins/${area}/.claude-plugin/plugin.json`).name).toBe(`chismoso-${area}`);
      expect(existsSync(new URL(`plugins/${area}/.mcp.json`, root))).toBe(false);
    }
  });

  it('cada skill está en un solo área y es la misma de skills/', () => {
    const found: string[] = [];
    for (const area of list('plugins/')) {
      for (const skill of list(`plugins/${area}/skills/`)) {
        found.push(skill);
        const file = `skills/${skill}/SKILL.md`;
        expect(readFileSync(new URL(`plugins/${area}/${file}`, root), 'utf8')).toBe(readFileSync(new URL(file, root), 'utf8'));
      }
    }
    expect(found.sort()).toEqual(list('skills/'));
  });
});
