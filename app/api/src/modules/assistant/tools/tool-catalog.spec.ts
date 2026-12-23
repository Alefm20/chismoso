import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TOOL_CATALOG, assertNoExternal, toolDef } from './tool-catalog.js';
import { SCOPE_KEYS } from '../scopes/scope-keys.js';
import { toolsForScope } from '../scopes/scope-registry.js';

// Pantallas (sin `all`) cuyo chat declara la tool.
const scopesOf = (id: string) => SCOPE_KEYS.filter((k) => k !== 'all' && toolsForScope(k).some((t) => t.id === id));

describe('tool catalog', () => {
  it('son exactamente las 9 tools del contrato con el plugin', () => {
    expect(TOOL_CATALOG.map((t) => t.id).sort()).toEqual([
      'get_plan_status',
      'get_plan_step_log',
      'knowledge_context',
      'knowledge_neighbors',
      'list_active_plans',
      'propose_cancel_plan',
      'propose_knowledge',
      'propose_plan',
      'system_health',
    ]);
  });

  it('ids únicos y con snake_case', () => {
    const ids = TOOL_CATALOG.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('`all` expone todo el catálogo y los ámbitos de página, tools del catálogo', () => {
    expect(toolsForScope('all')).toHaveLength(TOOL_CATALOG.length);
    for (const key of SCOPE_KEYS.filter((k) => k !== 'all')) {
      const tools = toolsForScope(key);
      expect(tools.length).toBeGreaterThan(0);
      for (const tool of tools) expect(TOOL_CATALOG).toContain(tool);
    }
  });

  it('toda tool está en al menos un ámbito de página', () => {
    for (const t of TOOL_CATALOG) expect(scopesOf(t.id).length).toBeGreaterThan(0);
  });

  it('toda tool que escribe datos exige aceptación, salvo las propose_* (crean una tarjeta que decide la persona)', () => {
    for (const t of TOOL_CATALOG.filter((x) => x.risk !== 'read')) {
      expect(t.acceptance || t.id.startsWith('propose_'), t.id).toBe(true);
    }
  });

  it('nada en el catálogo aprueba, confirma, envía ni borra', () => {
    for (const t of TOOL_CATALOG) expect(t.id).not.toMatch(/approve|confirm|send|delete|remove/);
  });

  it('S4 · propose_plan: escribe sin aceptación (la tarjeta del plan es la aprobación) y solo está en pantallas que pueden ir a segundo plano', () => {
    expect(toolDef('propose_plan')).toMatchObject({ risk: 'write', acceptance: false });
    expect([...scopesOf('propose_plan')].sort()).toEqual(['agent']);
    expect(toolsForScope('all').map((t) => t.id)).toContain('propose_plan');
  });

  it('el catálogo no tiene tools externas y assertNoExternal las rechaza', () => {
    expect(() => assertNoExternal(TOOL_CATALOG)).not.toThrow();
    expect(() => assertNoExternal([{ id: 'send_x', risk: 'external', summary: '', acceptance: true }])).toThrow(/send_x/);
  });

  it('los ámbitos de solo lectura no incluyen tools que modifican datos de negocio', () => {
    for (const key of ['summary', 'agent', 'settings'] as const) {
      const writes = toolsForScope(key).filter((t) => t.risk !== 'read' && t.id !== 'propose_knowledge' && t.id !== 'propose_plan' && t.id !== 'propose_cancel_plan');
      expect(writes.map((t) => t.id), key).toEqual([]);
    }
  });
});

// Contrato con el plugin (repo hermano): cada tool del catálogo debe existir en
// su manifiesto; si no, el ámbito la anunciaría y Claude no podría usarla.
// Se omite si el plugin no está junto a la API (CI de un solo repo).
const MANIFEST = resolve(process.cwd(), '../claude/tools.manifest.json');

describe('contrato con app/claude', () => {
  it.skipIf(!existsSync(MANIFEST))('todas las tools del catálogo existen en tools.manifest.json', () => {
    const { tools } = JSON.parse(readFileSync(MANIFEST, 'utf8')) as { tools: string[] };
    const missing = TOOL_CATALOG.map((t) => t.id).filter((id) => !tools.includes(id));
    expect(missing, 'falta en el plugin (o ejecuta `npm run manifest` allí)').toEqual([]);
  });
});
