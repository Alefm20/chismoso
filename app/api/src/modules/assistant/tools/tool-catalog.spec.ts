import { PROPOSAL_ACTIONS } from '../proposals/proposal-actions.js';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TOOL_CATALOG, assertNoExternal, toolDef } from './tool-catalog.js';
import { SCOPE_KEYS } from '../scopes/scope-keys.js';
import { toolsForScope } from '../scopes/scope-registry.js';

// Pantallas (sin `all`) cuyo chat declara la tool.
const scopesOf = (id: string) => SCOPE_KEYS.filter((k) => k !== 'all' && toolsForScope(k).some((t) => t.id === id));

describe('tool catalog', () => {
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

  it('toda tool que escribe datos exige aceptación, salvo las que solo crean una tarjeta que decide la persona)', () => {
    // Crean una tarjeta con una acción de otro nombre.
    const cards = ['update_competitor', 'trigger_collection', 'trigger_store_sync', 'save_market_report'];
    // Un borrador de receta y su prueba no cambian lo que se lee: activarla sí es una tarjeta (recipe-authoring.e2e-spec.ts).
    const drafts = ['save_recipe_draft', 'test_recipe'];
    for (const t of TOOL_CATALOG.filter((x) => x.risk !== 'read')) {
      expect(t.acceptance || t.id.startsWith('propose_') || Object.hasOwn(PROPOSAL_ACTIONS, t.id) || cards.includes(t.id) || drafts.includes(t.id), t.id).toBe(true);
    }
  });

  it('cada tool declara su permiso (recurso.accion) o null si no necesita ninguno', () => {
    for (const t of TOOL_CATALOG) expect(t.permission === null || /^[a-z]+\.[a-z]+$/.test(t.permission), t.id).toBe(true);
    expect(toolDef('system_health')?.permission).toBeNull();
    expect(toolDef('propose_plan')?.permission).toBe('ia.usar');
  });

  it('une los archivos <dominio>.tools.ts: ninguno queda fuera', async () => {
    const files = readdirSync(resolve(import.meta.dirname)).filter((f) => f.endsWith('.tools.ts'));
    expect(files.sort()).toEqual(
      ['agents', 'catalog', 'collection', 'fx', 'general', 'iam', 'market', 'ops', 'recipes', 'store', 'study'].map((d) => `${d}.tools.ts`),
    );
    const ids: string[] = [];
    for (const f of files) {
      const mod = (await import(`./${f.replace(/\.ts$/, '.js')}`)) as Record<string, { id: string }[]>;
      for (const list of Object.values(mod)) ids.push(...list.map((t) => t.id));
    }
    expect(ids.sort()).toEqual(TOOL_CATALOG.map((t) => t.id).sort());
  });

  it('nada en el catálogo aprueba, confirma, envía ni borra', () => {
    for (const t of TOOL_CATALOG) expect(t.id).not.toMatch(/approve|confirm|send|delete|remove/);
  });

  it('S4 · propose_plan: escribe sin aceptación (la tarjeta del plan es la aprobación) y está en todas las pantallas (tools generales del plan)', () => {
    expect(toolDef('propose_plan')).toMatchObject({ risk: 'write', acceptance: false });
    expect(scopesOf('propose_plan')).toEqual(SCOPE_KEYS.filter((k) => k !== 'all'));
    expect(toolsForScope('all').map((t) => t.id)).toContain('propose_plan');
  });

  it('el catálogo no tiene tools externas y assertNoExternal las rechaza', () => {
    expect(() => assertNoExternal(TOOL_CATALOG)).not.toThrow();
    expect(() => assertNoExternal([{ id: 'send_x', risk: 'external', summary: '', acceptance: true, permission: null }])).toThrow(/send_x/);
  });

  it('los ámbitos de solo lectura no incluyen tools que modifican datos de negocio', () => {
    for (const key of ['summary', 'settings'] as const) {
      const writes = toolsForScope(key).filter((t) => t.risk !== 'read' && t.id !== 'propose_knowledge' && t.id !== 'propose_knowledge_update' && t.id !== 'propose_plan' && t.id !== 'propose_cancel_plan');
      expect(writes.map((t) => t.id), key).toEqual([]);
    }
  });
});

// Contrato con el plugin: cada tool del catálogo debe existir en su manifiesto
// (si no, el ámbito la anunciaría y Claude no podría usarla) y al revés (una tool
// sin catálogo no tendría riesgo, aceptación ni permiso declarados). Es la única
// lista: ningún test copia los nombres, para que dos ramas puedan añadir tools a la vez.
// El manifiesto está versionado: si no está, la prueba falla.
const manifestDiff = (catalog: string[], manifest: string[]) => ({
  missing: catalog.filter((id) => !manifest.includes(id)),
  extra: manifest.filter((id) => !catalog.includes(id)),
});
const MANIFEST = resolve(process.cwd(), '../claude/tools.manifest.json');

describe('contrato con app/claude', () => {
  it('el catálogo y tools.manifest.json tienen las mismas tools', () => {
    const { tools } = JSON.parse(readFileSync(MANIFEST, 'utf8')) as { tools: string[] };
    const { missing, extra } = manifestDiff(TOOL_CATALOG.map((t) => t.id), tools);
    expect(missing, 'falta en el plugin (o ejecuta `npm run manifest` allí)').toEqual([]);
    expect(extra, 'está en el plugin y no en el catálogo: decláralas en tools/<dominio>.tools.ts').toEqual([]);
  });

  it('detecta tanto las que faltan como las que sobran', () => {
    expect(manifestDiff(['a', 'b'], ['b', 'c'])).toEqual({ missing: ['a'], extra: ['c'] });
  });
});
