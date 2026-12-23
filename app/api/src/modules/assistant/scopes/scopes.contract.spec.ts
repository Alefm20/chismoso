import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAT_DIR, loadChats, parseChatFile } from '../chat-loader.js';
import { TOOL_CATALOG } from '../tools/tool-catalog.js';
import { GENERAL_TOOLS } from '../tools/general.tools.js';
import { SCOPE_KEYS } from './scope-keys.js';
import { PLAN_COMMON_TOOLS, PLAN_TABLE } from './test-plan-table.js';

const raw = (dir: string) => parseChatFile(readFileSync(join(CHAT_DIR, dir, 'system-prompt.md'), 'utf8'), dir);

describe('contrato de ámbitos con el plan', () => {
  it('son las 15 claves de la tabla, en su orden', () => {
    expect(SCOPE_KEYS).toEqual(Object.keys(PLAN_TABLE));
    expect(SCOPE_KEYS).toHaveLength(15);
  });

  it('cada clave tiene su carpeta en chat/ y sus rutas, y no sobra ninguna carpeta', () => {
    expect(Object.fromEntries(loadChats().map((c) => [c.key, { dir: c.dir, paths: c.paths }]))).toEqual(
      Object.fromEntries(Object.entries(PLAN_TABLE).map(([key, { dir, paths }]) => [key, { dir, paths }])),
    );
    const dirs = readdirSync(CHAT_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(dirs.sort()).toEqual(Object.values(PLAN_TABLE).map((s) => s.dir).sort());
  });

  it('solo `all` usa "*" en tools, skills y hooks', () => {
    for (const [key, { dir }] of Object.entries(PLAN_TABLE)) {
      const { tools, skills, hooks } = raw(dir);
      const stars = [tools, skills, hooks].filter((v) => v === '*' || (Array.isArray(v) && v.includes('*')));
      expect(stars, key).toEqual(key === 'all' ? ['*', '*', '*'] : []);
    }
  });

  it('solo buscan en Internet el asistente general, Estudio, Competencias y Recogida', () => {
    const searching = Object.keys(PLAN_TABLE).filter((key) => PLAN_TABLE[key].web);
    expect(searching).toEqual(['all', 'study', 'competitors', 'collection']);
    expect(loadChats().filter((c) => c.web).map((c) => c.key)).toEqual(searching);
  });

  it('ninguna pantalla tiene skills fuera de su fila', () => {
    for (const { key, skills } of loadChats()) {
      const planned = PLAN_TABLE[key].skills;
      if (planned !== '*') expect(skills.filter((s) => !planned.includes(s)), key).toEqual([]);
    }
  });

  it('cada pantalla tiene las tools comunes, las de su fila que ya existen y ninguna más', () => {
    const catalog = TOOL_CATALOG.map((t) => t.id);
    for (const id of PLAN_COMMON_TOOLS) expect(GENERAL_TOOLS.map((t) => t.id)).toContain(id);
    for (const { key, tools } of loadChats()) {
      const { own } = PLAN_TABLE[key];
      for (const id of PLAN_COMMON_TOOLS) expect(tools, `${key}: falta ${id}`).toContain(id);
      if (own !== '*') {
        const pending = own.filter((id) => catalog.includes(id) && !tools.includes(id));
        expect(pending, `${key}: ya están en el catálogo y faltan en su chat`).toEqual([]);
      }
      for (const id of tools) {
        expect(catalog, `${key}: ${id}`).toContain(id);
        if (own !== '*') expect([...PLAN_COMMON_TOOLS, ...own], `${key}: ${id} no está en su fila`).toContain(id);
      }
    }
    expect(loadChats().find((c) => c.key === 'all')!.tools).toEqual(catalog);
  });
});
