import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAT_DIR, loadChats, parseChatFile } from '../chat-loader.js';
import { TOOL_CATALOG } from '../tools/tool-catalog.js';
import { GENERAL_TOOLS } from '../tools/general.tools.js';
import { SCOPE_KEYS } from './scope-keys.js';

// REQ-110 · Tabla «Pantallas y sus asistentes» del plan maestro: clave → carpeta y rutas.
const SCREENS: Record<string, { dir: string; paths: string[] }> = {
  all: { dir: 'assistant', paths: ['/assistant'] },
  summary: { dir: 'summary', paths: ['/'] },
  notifications: { dir: 'notifications', paths: ['/notifications'] },
  study: { dir: 'study', paths: ['/market'] },
  competitors: { dir: 'competitors', paths: ['/competitors'] },
  offers: { dir: 'offers', paths: ['/offers'] },
  matching: { dir: 'matching', paths: ['/matching'] },
  products: { dir: 'products', paths: ['/products'] },
  collection: { dir: 'collection', paths: ['/collection'] },
  rates: { dir: 'rates', paths: ['/rates'] },
  agent: { dir: 'agent', paths: ['/agent'] },
  settings: { dir: 'settings', paths: ['/settings'] },
  store: { dir: 'store', paths: ['/settings/tiodomin'] },
  users: { dir: 'users', paths: ['/settings/users', '/settings/roles'] },
  audit: { dir: 'audit', paths: ['/audit'] },
};

// Las tienen todas las pantallas.
const COMMON = [
  'knowledge_context', 'knowledge_neighbors', 'propose_knowledge', 'propose_plan',
  'list_active_plans', 'get_plan_status', 'get_plan_step_log', 'propose_cancel_plan',
];

const raw = (dir: string) => parseChatFile(readFileSync(join(CHAT_DIR, dir, 'system-prompt.md'), 'utf8'), dir);

describe('contrato de ámbitos con el plan', () => {
  it('son las 15 claves de la tabla, en su orden', () => {
    expect(SCOPE_KEYS).toEqual(Object.keys(SCREENS));
    expect(SCOPE_KEYS).toHaveLength(15);
  });

  it('cada clave tiene su carpeta en chat/ y sus rutas, y no sobra ninguna carpeta', () => {
    expect(Object.fromEntries(loadChats().map((c) => [c.key, { dir: c.dir, paths: c.paths }]))).toEqual(SCREENS);
    const dirs = readdirSync(CHAT_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(dirs.sort()).toEqual(Object.values(SCREENS).map((s) => s.dir).sort());
  });

  it('solo `all` usa "*" en tools, skills y hooks', () => {
    for (const [key, { dir }] of Object.entries(SCREENS)) {
      const { tools, skills, hooks } = raw(dir);
      const stars = [tools, skills, hooks].filter((v) => v === '*' || (Array.isArray(v) && v.includes('*')));
      expect(stars, key).toEqual(key === 'all' ? ['*', '*', '*'] : []);
    }
  });

  it('las tools de cada pantalla existen y ninguna se queda sin las comunes', () => {
    const catalog = TOOL_CATALOG.map((t) => t.id);
    for (const key of COMMON) expect(GENERAL_TOOLS.map((t) => t.id)).toContain(key);
    for (const { key, tools } of loadChats()) {
      for (const id of tools) expect(catalog, `${key}: ${id}`).toContain(id);
      for (const id of COMMON) expect(tools, `${key}: falta ${id}`).toContain(id);
    }
  });
});
