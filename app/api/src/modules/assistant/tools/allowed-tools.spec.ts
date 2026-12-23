import { PERMISSION_KEYS, PLUGIN_DENIED_PERMISSIONS } from '../../../core/auth/permission-registry.js';
import { DEFAULT_POLICIES } from '../../../core/system-settings/system-settings.schemas.js';
import { buildSystemPrompt } from '../prompts/assistant-prompt.js';
import { SCOPE_KEYS } from '../scopes/scope-keys.js';
import { RETIRED_SCOPE, scopeViews, toolsFor, toolsForScope } from '../scopes/scope-registry.js';
import { allowedTools } from './allowed-tools.js';
import { TOOL_CATALOG, type ToolDef } from './tool-catalog.js';

const ids = (tools: readonly ToolDef[]) => tools.map((t) => t.id);
const perms = (...keys: string[]) => new Set(keys);
const EVERY = new Set<string>(PERMISSION_KEYS);
const tool = (over: Partial<ToolDef>): ToolDef => ({ id: 'x', risk: 'read', summary: '', acceptance: false, permission: null, ...over });

describe('tools = pantalla ∩ permisos ∩ política', () => {
  it('cada permiso quitado quita sus tools y solo esas, en todas las pantallas', () => {
    for (const scope of [...SCOPE_KEYS, RETIRED_SCOPE] as const) {
      expect(ids(toolsFor(scope, EVERY)), scope).toEqual(ids(toolsForScope(scope)));
      for (const key of PERMISSION_KEYS) {
        const without = new Set([...EVERY].filter((k) => k !== key));
        expect(ids(toolsFor(scope, without)), `${scope} sin ${key}`).toEqual(ids(toolsForScope(scope).filter((t) => t.permission !== key)));
      }
    }
  });

  it('usuarios y auditoría: su tool con su permiso; tenerlo no la lleva a otra pantalla', () => {
    expect(ids(toolsFor('users', perms('ia.usar', 'usuarios.ver')))).toContain('list_users');
    expect(ids(toolsFor('users', perms('ia.usar')))).not.toContain('list_users');
    expect(ids(toolsFor('audit', perms('auditoria.ver')))).toEqual(['search_audit']);
    expect(ids(toolsFor('audit', perms('auditoria.ver', 'usuarios.ver')))).toEqual(['list_users', 'search_audit']);
    expect(ids(toolsFor('rates', EVERY))).not.toContain('list_users');
  });

  it('sin permisos solo quedan las que no piden ninguno', () => {
    for (const scope of SCOPE_KEYS) expect(toolsFor(scope, perms()).every((t) => t.permission === null)).toBe(true);
  });

  it('un permiso vetado al asistente no da la tool aunque la persona lo tenga; el catálogo no pide ninguno', () => {
    for (const key of PLUGIN_DENIED_PERMISSIONS) expect(allowedTools([tool({ permission: key as ToolDef['permission'] })], EVERY), key).toEqual([]);
    expect(TOOL_CATALOG.filter((t) => t.permission && PLUGIN_DENIED_PERMISSIONS.has(t.permission))).toEqual([]);
  });

  it('la política de autonomía: EXTERNAL la quita, y sin saber la política no se ofrece', () => {
    const search = [tool({ action: 'search' })];
    expect(allowedTools(search, EVERY, DEFAULT_POLICIES)).toHaveLength(1);
    expect(allowedTools(search, EVERY, { ...DEFAULT_POLICIES, search: 'PREPARE' })).toHaveLength(1);
    expect(allowedTools(search, EVERY, { ...DEFAULT_POLICIES, search: 'EXTERNAL' })).toEqual([]);
    expect(allowedTools(search, EVERY)).toEqual([]);
  });

  it('el prompt y GET /assistant/scopes solo nombran las que tiene, y el prompt dice que faltan', () => {
    const p = buildSystemPrompt('users', false, undefined, toolsFor('users', perms('ia.usar')));
    expect(p).not.toContain('- list_users:');
    expect(p).not.toContain('- knowledge_context:');
    expect(p).toMatch(/su rol no las permite/);
    expect(buildSystemPrompt('users')).not.toMatch(/su rol no las permite/);
    const view = scopeViews(undefined, (scope) => toolsFor(scope, perms('ia.usar'))).find((v) => v.key === 'users')!;
    expect(view.tools).not.toContain('list_users');
    expect(view.tools).toContain('propose_plan');
  });
});
